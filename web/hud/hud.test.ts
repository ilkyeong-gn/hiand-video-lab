import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BeaconEvent } from '../shared/contract'
import { HUD_ROWS, createHud } from './hud'
import { readPlaybackQuality, watchDroppedFrames } from './quality'
import { bufferAhead, formatBitrate, watchVideo } from './stats'

const base = { run: 'E4-r1', session: 's', t: 1 }
const row = (key: string) => document.querySelector<HTMLElement>(`[data-hud-row="${key}"]`)?.textContent

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
})

describe('createHud', () => {
  it('고정 위치 패널, 기본은 접힌 한 줄이고 누르면 펼쳐진다', () => {
    const hud = createHud(document.body)
    expect(hud.element.style.position).toBe('fixed')
    expect(hud.element.dataset.expanded).toBe('false')
    const bar = hud.element.querySelector('button')!
    expect(bar.getAttribute('aria-expanded')).toBe('false')
    bar.click()
    expect(hud.expanded).toBe(true)
    expect(bar.getAttribute('aria-expanded')).toBe('true')
    hud.toggle(false)
    expect(hud.element.dataset.expanded).toBe('false')
  })

  it('정해진 행을 모두 그리고, setRow는 행과 한 줄 요약을 고친다. 모르는 키는 끝에 붙는다', () => {
    const hud = createHud(document.body)
    for (const [key] of HUD_ROWS) expect(row(key)).toBe('–')
    hud.setRow('engine', 'hlsjs')
    hud.setRow('height', '720p')
    hud.setRow('custom-key', 'x')
    expect(row('engine')).toBe('hlsjs')
    expect(row('custom-key')).toBe('x')
    expect(hud.element.querySelector('button')!.textContent).toContain('hlsjs | 720p')
  })

  it('접힌 한 줄은 값을 짧게 줄여 화질·자막 어긋남·끊김을 앞에 둔다', () => {
    const hud = createHud(document.body)
    hud.setRow('engine', 'hlsjs · subs=custom')
    hud.setRow('choice', '720p (smooth)')
    hud.setRow('height', '720p (1280×720)')
    hud.setRow('buffer', '8.1s @ 3.9s')
    hud.log({ ...base, type: 'stall', phase: 'start' })
    hud.log({ ...base, type: 'cue', phase: 'shown', cueId: 'c04', scheduledStart: 4, offsetMs: 23, renderer: 'custom' })
    hud.log({ ...base, type: 'droppedFrames', dropped: 2, total: 300 })
    expect(hud.element.querySelector('button')!.textContent).toBe(
      '▸ hlsjs | 720p | 720p | 자막 c04 +23ms | 끊김 1회·0.0s! | buf 8.1s | drop 2/300',
    )
  })

  it('log: 이벤트로 끊김·화질·자막 어긋남·떨어진 프레임 행을 채운다', () => {
    const hud = createHud(document.body)
    const events: BeaconEvent[] = [
      { ...base, type: 'stall', phase: 'start' },
      { ...base, type: 'stall', phase: 'end', durationMs: 1250 },
      { ...base, type: 'stall', phase: 'start' },
      { ...base, type: 'levelRequested', choice: 720, mode: 'smooth' },
      { ...base, type: 'levelSwitched', height: 720, auto: false, reportedBy: 'engine' },
      { ...base, type: 'cue', phase: 'shown', cueId: 'c04', scheduledStart: 4, offsetMs: 23, renderer: 'custom' },
      { ...base, type: 'droppedFrames', dropped: 2, total: 300 },
    ]
    events.forEach((e) => hud.log(e))
    expect(row('stalls')).toBe('2회 · 1.3s (끊김 중)')
    expect(row('choice')).toBe('720p (smooth)')
    expect(row('level')).toBe('720p')
    expect(row('subs')).toBe('c04 +23ms')
    expect(row('dropped')).toBe('2/300')
    hud.log({ ...base, type: 'cue', phase: 'hidden', cueId: 'c04', scheduledStart: 4, offsetMs: 1805, renderer: 'custom' })
    expect(row('subs')).toBe('c04 +23ms (끝)')
    hud.log({ ...base, type: 'cue', phase: 'shown', cueId: 'c06', scheduledStart: 6, offsetMs: -40, renderer: 'custom' })
    expect(row('subs')).toBe('c06 -40ms')
    expect(hud.element.querySelectorAll('.lab-hud-log li').length).toBe(8)
  })

  it('destroy는 패널을 걷어 낸다', () => {
    const hud = createHud(document.body)
    hud.destroy()
    expect(document.querySelector('[data-lab-hud]')).toBeNull()
  })
})

describe('stats', () => {
  const ranges = (...pairs: [number, number][]) => ({
    length: pairs.length,
    start: (i: number) => pairs[i]![0],
    end: (i: number) => pairs[i]![1],
  })
  it('bufferAhead: 지금 위치가 든 구간의 끝까지', () => {
    expect(bufferAhead(ranges([0, 12]), 4)).toBe(8)
    expect(bufferAhead(ranges([0, 6], [10, 18]), 11)).toBe(7)
    expect(bufferAhead(ranges([0, 6], [10, 18]), 8)).toBe(0)
    expect(bufferAhead(ranges([0.05, 6]), 0)).toBeCloseTo(6)
    expect(bufferAhead(ranges(), 3)).toBe(0)
  })
  it('formatBitrate', () => {
    expect(formatBitrate(6_135_114)).toBe('6.1 Mbps')
    expect(formatBitrate(834_901)).toBe('835 kbps')
    expect(formatBitrate(Number.NaN)).toBe('–')
  })
  it('watchVideo: 실제 videoHeight·버퍼·대역폭 추정 행을 채운다', () => {
    vi.useFakeTimers()
    const hud = createHud(document.body)
    const video = document.createElement('video')
    Object.defineProperties(video, {
      videoHeight: { value: 720 },
      videoWidth: { value: 1280 },
      currentTime: { value: 3, writable: true },
      buffered: { value: ranges([0, 12]) },
    })
    const engine = { hlsInstance: () => ({ bandwidthEstimate: 9_800_000 }) } as never
    const stop = watchVideo(hud, video, { engine })
    expect(row('height')).toBe('720p (1280×720)')
    expect(row('buffer')).toBe('9.0s @ 3.0s')
    expect(row('bandwidth')).toBe('9.8 Mbps')
    stop()
  })
})

describe('quality: 떨어진 프레임', () => {
  it('getVideoPlaybackQuality를 주기마다 읽고, 값이 바뀐 때만 낸다', () => {
    vi.useFakeTimers()
    const video = document.createElement('video')
    let q = { droppedVideoFrames: 0, totalVideoFrames: 150 }
    video.getVideoPlaybackQuality = () => q as VideoPlaybackQuality
    Object.defineProperty(video, 'currentTime', { get: () => q.totalVideoFrames / 30 })
    const out: unknown[] = []
    const stop = watchDroppedFrames(video, (b) => out.push(b), 5000)
    vi.advanceTimersByTime(5000)
    vi.advanceTimersByTime(5000) // 그대로면 내지 않는다
    q = { droppedVideoFrames: 3, totalVideoFrames: 300 }
    vi.advanceTimersByTime(5000)
    stop()
    expect(out).toEqual([
      { type: 'droppedFrames', dropped: 0, total: 150, mediaTime: 5 },
      { type: 'droppedFrames', dropped: 3, total: 300, mediaTime: 10 },
    ])
  })
  it('예전 WebKit은 webkit* 속성으로 읽는다(디코드 수에 떨어진 프레임이 들어 있어 더하지 않는다)', () => {
    const video = document.createElement('video') as HTMLVideoElement & Record<string, unknown>
    Object.defineProperty(video, 'getVideoPlaybackQuality', { value: undefined })
    video.webkitDecodedFrameCount = 97
    video.webkitDroppedFrameCount = 3
    expect(readPlaybackQuality(video)).toEqual({ dropped: 3, total: 97 })
  })
})
