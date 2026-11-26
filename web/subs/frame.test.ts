// L5 subclock. subs=frame 렌더러 단위 시험: 큐 고르기, 재진입 무시, rVFC 없을 때 rAF 대체, 루프 멈춤·해제,
// 소스 교체(swap)·늦은 VTT·숨김 탭 복귀·유한수가 아닌 시각.
// jsdom은 미디어·TextTrack이 없어서 <track>.track, 재생 상태, 프레임 콜백을 흉내 내고 프레임을 손으로 돌린다.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { CueEvent, SubtitleRenderer, SubtitleTrackSource } from '../shared/contract'
import { CUSTOM_CUE_CLASS } from './custom'
import { createFrameRenderer, pickCues } from './frame'
import { createRenderer } from './index'

interface FakeCue {
  id: string
  startTime: number
  endTime: number
  text: string
}

const cue = (id: string, startTime: number, endTime: number, text: string) =>
  ({ id, startTime, endTime, text }) as FakeCue

/** 씨앗 자막(.seed-media/subtitles)과 같은 모양: c00·c02·…, 1.8초씩 */
function seedCues(lang: string): FakeCue[] {
  return [0, 2, 4, 6, 8, 10].map((s) => {
    const id = `c${String(s).padStart(2, '0')}`
    return cue(id, s, s + 1.8, `[${String(s).padStart(2, '0')}.0] ${lang === 'en' ? 'Subtitle' : '자막'} ${s}`)
  })
}

/** TextTrack 흉내: 끈(disabled) 트랙은 cues가 null, VTT를 받기 전(loaded 전)에는 빈 목록 */
class FakeTextTrack extends EventTarget {
  mode: TextTrackMode = 'disabled'
  loaded = false
  readonly activeCues = null
  constructor(private readonly list: FakeCue[]) {
    super()
  }
  get cues(): FakeCue[] | null {
    if (this.mode === 'disabled') return null
    return this.loaded ? this.list : []
  }
}

const fakeTracks = new WeakMap<HTMLTrackElement, FakeTextTrack>()

beforeAll(() => {
  Object.defineProperty(HTMLTrackElement.prototype, 'track', {
    configurable: true,
    get(this: HTMLTrackElement) {
      let track = fakeTracks.get(this)
      if (!track) {
        track = new FakeTextTrack(seedCues(this.srclang))
        fakeTracks.set(this, track)
      }
      return track
    },
  })
})

afterAll(() => {
  delete (HTMLTrackElement.prototype as { track?: unknown }).track
})

const SOURCES: SubtitleTrackSource[] = [
  { language: 'KO', url: '/media/subtitles/ko.vtt', source: 'UPLOADED' },
  { language: 'EN', url: '/media/subtitles/en.vtt', source: 'UPLOADED' },
]

/** rVFC의 mediaTime이 currentTime보다 이만큼 앞선 프레임이라고 둔다(어느 시계를 썼는지 가리려고) */
const RVFC_LAG = 0.02

let visibility: DocumentVisibilityState = 'visible'
let cleanup: Array<() => void> = []

afterEach(() => {
  for (const fn of cleanup.splice(0)) fn()
  vi.restoreAllMocks()
  visibility = 'visible'
  delete (document as { visibilityState?: unknown }).visibilityState
  document.body.replaceChildren()
})

async function setup({ rvfc = true }: { rvfc?: boolean } = {}) {
  const video = document.createElement('video')
  const state = { currentTime: 0, paused: true, ended: false, seeking: false }
  for (const key of Object.keys(state) as (keyof typeof state)[]) {
    Object.defineProperty(video, key, {
      configurable: true,
      get: () => state[key],
      set: (value: never) => {
        state[key] = value
      },
    })
  }
  Object.defineProperty(video, 'textTracks', { value: new EventTarget() })
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })

  /** 걸려 있는 프레임 콜백 */
  const pending = new Map<number, (mediaTime: number) => void>()
  let nextId = 1
  if (rvfc) {
    video.requestVideoFrameCallback = (cb) => {
      const id = nextId++
      pending.set(id, (t) => cb(performance.now(), { mediaTime: t } as VideoFrameCallbackMetadata))
      return id
    }
    video.cancelVideoFrameCallback = (id) => void pending.delete(id)
  } else {
    expect('requestVideoFrameCallback' in video).toBe(false)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextId++
      pending.set(id, () => cb(performance.now()))
      return id
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => void pending.delete(id))
  }

  const overlay = document.createElement('div')
  document.body.append(video, overlay)
  const renderer = createFrameRenderer()
  cleanup.push(() => renderer.destroy())
  const events: CueEvent[] = []
  renderer.on((event) => events.push(event))
  await renderer.attach(video, overlay, SOURCES)
  renderer.select('KO')

  const fire = (name: string) => video.dispatchEvent(new Event(name))
  return {
    video,
    overlay,
    renderer: renderer as SubtitleRenderer,
    events,
    pending,
    /** 다음 프레임을 돌린다. 화면에 올라간 프레임의 미디어 시각이 t */
    frame(t: number) {
      expect(pending.size, `t=${t} 프레임 콜백은 하나만 걸려 있어야 한다`).toBe(1)
      const [id, cb] = [...pending][0]!
      pending.delete(id)
      state.currentTime = rvfc ? t + RVFC_LAG : t
      cb(t)
    },
    play() {
      state.paused = false
      fire('play')
      fire('playing')
    },
    pause() {
      state.paused = true
      fire('pause')
    },
    /** 탐색: seeking → (위치 바뀜) → seeked */
    seek(t: number) {
      state.seeking = true
      fire('seeking')
      state.currentTime = t
      state.seeking = false
      fire('seeked')
    },
    /** 이 언어의 VTT를 다 받았다 */
    loaded(srclang: string) {
      const el = video.querySelector<HTMLTrackElement>(`track[srclang="${srclang}"]`)!
      fakeTracks.get(el)!.loaded = true
      el.dispatchEvent(new Event('load'))
    },
    /** swap 엔진처럼 pause 이벤트 없이 src를 바꾼다: 위치 0, paused(load 알고리즘), emptied */
    swapSource() {
      state.paused = true
      state.currentTime = 0
      fire('emptied')
    },
    state,
    fire,
    shown: () => [...overlay.querySelectorAll(`.${CUSTOM_CUE_CLASS}`)].map((s) => s.textContent),
    log: () => events.map((e) => `${e.type}:${e.cueId}@${e.mediaTime.toFixed(2)}`),
  }
}

describe('pickCues', () => {
  const track = {
    cues: [cue('c02', 2, 3.8, 'b'), cue('c00', 0, 1.8, 'a'), cue('c03', 3, 4, 'overlap')] as unknown as TextTrackCueList,
  }
  const ids = (t: number) => pickCues(track, t).map((c) => c.id)

  it('startTime <= t < endTime인 큐를 시작 순으로 고른다', () => {
    expect(ids(0)).toEqual(['c00'])
    expect(ids(1.9)).toEqual([])
    expect(ids(2)).toEqual(['c02'])
    expect(ids(3.5)).toEqual(['c02', 'c03'])
    expect(ids(3.8)).toEqual(['c03']) // 끝 시각에는 이미 사라졌다
  })

  it('트랙이 없거나 큐를 아직 받지 않았으면 빈 배열', () => {
    expect(pickCues(null, 1)).toEqual([])
    expect(pickCues({ cues: null }, 1)).toEqual([])
  })
})

describe('createFrameRenderer (rVFC)', () => {
  it('createRenderer(frame)는 frame 렌더러', () => {
    expect(createRenderer('frame')?.kind).toBe('frame')
  })

  it('연속 재생 중 새로 시작한 큐만 cueShown, 시각은 그 프레임의 mediaTime', async () => {
    const t = await setup()
    // 재생 전에 VTT를 받으면 지금 보일 큐를 한 번 그린다. 붙일 때(0초) 이미 시작한 c00은 재지 않는다
    t.loaded('ko')
    expect(t.shown()).toEqual(['[00.0] 자막 0'])
    expect(t.pending.size).toBe(0)

    t.play()
    t.frame(1.0)
    t.frame(1.98)
    expect(t.shown()).toEqual([])
    expect(t.events).toEqual([])
    t.frame(2.01)
    expect(t.shown()).toEqual(['[02.0] 자막 2'])
    expect(t.events).toHaveLength(1)
    expect(t.events[0]).toMatchObject({ type: 'cueShown', cueId: 'c02', scheduledStart: 2, mediaTime: 2.01 })
    expect(t.events[0]!.at).toBeGreaterThan(0)
    t.frame(2.5) // 같은 큐가 계속 보이면 아무것도 내지 않는다
    t.frame(3.81)
    expect(t.log()).toEqual(['cueShown:c02@2.01', 'cueHidden:c02@3.81'])
    expect(t.shown()).toEqual([])
  })

  it('탐색·소스 교체(emptied)·언어 전환 뒤 이미 시작한 큐는 재지 않고, 그 뒤 새로 시작한 큐만 잰다', async () => {
    const t = await setup()
    t.loaded('ko')
    t.play()
    t.frame(2.1)
    // c00 한가운데로 되감는다(재진입): c00은 보이지만 재지 않는다. c02는 다시 새로 시작하므로 잰다
    t.seek(0.9)
    t.frame(0.93)
    expect(t.shown()).toEqual(['[00.0] 자막 0'])
    t.frame(2.0)
    // c06 한가운데로 건너뛴다
    t.seek(6.5)
    t.frame(6.53)
    expect(t.shown()).toEqual(['[06.0] 자막 6'])
    // c06이 보이는 도중 EN으로: 새 트랙의 c06도 재지 않는다
    t.renderer.select('EN')
    t.loaded('en')
    t.frame(6.6)
    expect(t.shown()).toEqual(['[06.0] Subtitle 6'])
    t.frame(8.0)
    expect(t.log()).toEqual(['cueShown:c02@2.10', 'cueShown:c02@2.00', 'cueShown:c08@8.00'])
  })

  it('일시정지·끝·숨김 탭이면 루프를 멈추고, 재생하면 하나만 다시 건다. destroy는 콜백을 모두 푼다', async () => {
    const t = await setup()
    t.loaded('ko')
    expect(t.pending.size).toBe(0)
    t.play()
    t.play() // play·playing이 겹쳐 와도 루프는 하나
    expect(t.pending.size).toBe(1)
    t.frame(1.9)

    t.pause()
    expect(t.pending.size).toBe(0)
    // 1.9 프레임 뒤 멈췄다가 다시 재생: 이어지는 재생이므로 c02는 잰다
    t.play()
    t.frame(2.03)
    expect(t.log()).toEqual(['cueShown:c02@2.03'])

    visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(t.pending.size).toBe(0)
    // 숨김 동안 c04가 시작했다. 돌아오면 이벤트 없이 맞춘다
    t.state.currentTime = 4.3
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(t.shown()).toEqual(['[04.0] 자막 4'])
    t.frame(4.4)
    t.frame(6.0)
    expect(t.log()).toEqual(['cueShown:c02@2.03', 'cueShown:c06@6.00'])

    t.state.ended = true
    t.fire('ended')
    expect(t.pending.size).toBe(0)
    t.state.ended = false

    // pause 이벤트 없이 멈춰도(소스 교체 등) 다음 프레임에서 알아채고 다시 걸지 않는다
    t.play()
    t.state.paused = true
    t.frame(6.5)
    expect(t.pending.size).toBe(0)

    t.play()
    expect(t.pending.size).toBe(1)
    t.renderer.destroy()
    expect(t.pending.size).toBe(0)
    expect(t.overlay.childElementCount).toBe(0)
    expect(t.video.querySelectorAll('track')).toHaveLength(0)
    t.play()
    expect(t.pending.size).toBe(0)
  })

  it('언어를 끄면 지우고 재지 않는다', async () => {
    const t = await setup()
    t.loaded('ko')
    t.play()
    t.frame(2.05)
    t.renderer.select(null)
    expect(t.shown()).toEqual([])
    t.frame(4.05)
    expect(t.shown()).toEqual([])
    expect(t.log()).toEqual(['cueShown:c02@2.05'])
  })
})

describe.each([
  ['rVFC', true],
  ['rAF', false],
] as const)('소스 교체(swap, %s): pause 없이 emptied → loadedmetadata → seeked → playing', (_clock, rvfc) => {
  it('emptied에서 루프를 멈추고 자막을 비우며, 되살린 뒤 playing에서 다시 걸고 c00·c08을 재지 않는다', async () => {
    const t = await setup({ rvfc })
    t.loaded('ko')
    t.play()
    t.frame(8.05)
    t.frame(8.4)
    expect(t.shown()).toEqual(['[08.0] 자막 8'])
    expect(t.log()).toEqual(['cueShown:c08@8.05'])

    t.swapSource()
    expect(t.pending.size, '걸린 프레임 콜백을 푼다').toBe(0)
    expect(t.shown(), '위치 0의 c00을 그리지 않고 비운다').toEqual([])
    // 교체 대기 중 VTT load가 와도 위치 0으로 그리지 않는다
    t.loaded('ko')
    expect(t.shown()).toEqual([])

    // loadedmetadata에서 위치를 되살리고 곧바로 play (web/player/swap.ts와 같은 순서)
    t.fire('loadedmetadata')
    t.state.seeking = true
    t.fire('seeking')
    t.state.currentTime = 8.4
    t.state.paused = false
    t.fire('play')
    t.fire('loadeddata') // 탐색 중이라 watchContinuity는 아직 맞추지 않는다
    t.state.seeking = false
    t.fire('seeked')
    expect(t.shown()).toEqual(['[08.0] 자막 8'])
    t.fire('playing')
    expect(t.pending.size, '루프는 하나').toBe(1)
    t.frame(8.45)
    t.frame(10.02)
    expect(t.log()).toEqual(['cueShown:c08@8.05', 'cueShown:c10@10.02'])
  })

  it('emptied 앞뒤로 콜백이 남아 있어도 멈춘 동안의 프레임은 그리지도 재지도 않는다', async () => {
    const t = await setup({ rvfc })
    t.loaded('ko')
    t.play()
    t.frame(8.05)
    // src를 바꾼 직후, emptied 전에 걸려 있던 콜백이 위치 0으로 돈다
    t.state.paused = true
    t.frame(0)
    expect(t.shown()).toEqual(['[08.0] 자막 8'])
    expect(t.pending.size).toBe(0)
    t.state.currentTime = 0
    t.fire('emptied')
    expect(t.shown()).toEqual([])
    expect(t.log()).toEqual(['cueShown:c08@8.05'])
  })
})

describe('createFrameRenderer: 늦은 VTT·숨김 탭 복귀·유한수가 아닌 시각', () => {
  it('일시정지 중에 고른 언어의 VTT가 오면 이벤트 없이 맞추고 그린다', async () => {
    const t = await setup()
    t.play()
    t.frame(1.0)
    t.frame(2.5) // 아직 VTT가 없어 아무것도 그리지 않았다
    t.pause()
    t.loaded('ko')
    expect(t.shown()).toEqual(['[02.0] 자막 2'])
    expect(t.events, '이미 시작한 c02는 큰 어긋남으로 재지 않는다').toEqual([])
    t.play()
    t.frame(2.6)
    t.frame(4.01)
    expect(t.log()).toEqual(['cueShown:c04@4.01'])
  })

  it('고르지 않은 언어의 VTT load는 무시한다', async () => {
    const t = await setup()
    t.loaded('ko')
    t.play()
    t.frame(1.98) // currentTime은 2.00
    t.pause()
    t.loaded('en')
    expect(t.shown()).toEqual([])
    t.play()
    t.frame(2.01)
    expect(t.log()).toEqual(['cueShown:c02@2.01'])
  })

  it('숨김 탭에서 돌아올 때 탐색 중이면 다시 맞추지 않는다(seeked가 맞춘다)', async () => {
    const t = await setup()
    t.loaded('ko')
    t.play()
    t.frame(4.1)
    visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    // 숨김 동안 c00 한가운데로 되감기 시작
    t.state.seeking = true
    t.fire('seeking')
    t.state.currentTime = 0.9
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    // 탐색이 끝나기 전에 들어온 옛 위치의 프레임: 멈춘(suspended) 상태라 재지 않는다
    t.frame(4.2)
    t.state.seeking = false
    t.state.currentTime = 0.9
    t.fire('seeked')
    t.frame(0.95)
    expect(t.shown()).toEqual(['[00.0] 자막 0'])
    t.frame(2.0)
    expect(t.log()).toEqual(['cueShown:c04@4.10', 'cueShown:c02@2.00'])
  })

  it('숨김 탭에서 돌아올 때 소스 교체 중이면 다시 맞추지 않는다(되살린 뒤 loadeddata가 맞춘다)', async () => {
    const t = await setup()
    t.loaded('ko')
    t.play()
    t.frame(8.05)
    visibility = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    t.swapSource()
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    expect(t.shown()).toEqual([])
    // 탐색 없이 위치를 되살린 경우: loadeddata에서 watchContinuity가 맞춘다
    t.state.currentTime = 8.5
    t.fire('loadeddata')
    t.play()
    t.frame(8.6)
    expect(t.shown()).toEqual(['[08.0] 자막 8'])
    t.frame(10.0)
    expect(t.log()).toEqual(['cueShown:c08@8.05', 'cueShown:c10@10.00'])
  })

  it.each([
    ['rVFC', true],
    ['rAF', false],
  ] as const)('%s 시각이 유한수가 아니면 그 프레임을 건너뛰고 루프는 잇는다', async (_clock, rvfc) => {
    const t = await setup({ rvfc })
    t.loaded('ko')
    t.play()
    t.frame(2.05)
    t.frame(Number.NaN)
    expect(t.shown()).toEqual(['[02.0] 자막 2'])
    expect(t.pending.size).toBe(1)
    t.frame(2.5)
    t.frame(3.81)
    expect(t.log()).toEqual(['cueShown:c02@2.05', 'cueHidden:c02@3.81'])
    expect(t.events.every((e) => Number.isFinite(e.mediaTime))).toBe(true)
  })
})

describe('createFrameRenderer (rVFC 없음 → rAF)', () => {
  it('requestAnimationFrame 안의 currentTime으로 고르고 잰다', async () => {
    const t = await setup({ rvfc: false })
    t.loaded('ko')
    t.play()
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1)
    t.frame(1.5)
    t.frame(2.02)
    expect(t.shown()).toEqual(['[02.0] 자막 2'])
    t.seek(4.5)
    t.frame(4.52)
    t.frame(6.01)
    expect(t.log()).toEqual(['cueShown:c02@2.02', 'cueShown:c06@6.01'])
    t.pause()
    expect(window.cancelAnimationFrame).toHaveBeenCalled()
    expect(t.pending.size).toBe(0)
  })
})
