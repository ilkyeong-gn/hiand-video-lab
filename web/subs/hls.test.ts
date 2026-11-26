import { describe, expect, it } from 'vitest'
import type { PlaybackEngine } from '../shared/contract'
import { NO_SUBTITLE_PREFERENCE, createHlsRenderer, subtitlePreferenceFor, textTrackMatches } from './hls'

type Track = { id: number; lang: string; name: string; default: boolean }
type Listener = (...args: unknown[]) => void

/** hls.js 1.7.4 subtitle-track-controller가 트랙을 고르는 순서만 흉내 낸다 */
function fakeHls(tracks: Track[], options: { ignorePreference?: boolean } = {}) {
  const listeners = new Map<string, Set<Listener>>()
  let current = -1
  const loaded: number[] = [] // 자막 재생목록을 불러온 트랙(= 요청)
  const hls = {
    allSubtitleTracks: [] as Track[],
    subtitleTracks: [] as Track[],
    subtitleDisplay: true,
    config: { subtitlePreference: undefined as unknown },
    loaded,
    get subtitleTrack() {
      return current
    },
    set subtitleTrack(id: number) {
      if (id === current) return
      current = id
      if (id >= 0) loaded.push(id)
      hls.trigger('hlsSubtitleTrackSwitch')
    },
    on(e: string, fn: Listener) {
      if (!listeners.has(e)) listeners.set(e, new Set())
      listeners.get(e)!.add(fn)
    },
    off(e: string, fn: Listener) {
      listeners.get(e)?.delete(fn)
    },
    trigger(e: string) {
      for (const fn of [...(listeners.get(e) ?? [])]) fn(e, {})
    },
    manifestParsed() {
      hls.allSubtitleTracks = tracks
      hls.trigger('hlsManifestParsed')
    },
    /** switchLevel: 선호값(같은 객체)이 있으면 그 트랙, 없으면 DEFAULT=YES. 이벤트를 낸 뒤 setSubtitleTrack */
    levelLoading() {
      hls.subtitleTracks = tracks
      const pref = options.ignorePreference ? undefined : hls.config.subtitlePreference
      const id = pref !== undefined ? tracks.indexOf(pref as Track) : tracks.findIndex((t) => t.default)
      hls.trigger('hlsSubtitleTracksUpdated')
      hls.subtitleTrack = id
    },
  }
  return hls
}

const TRACKS: Track[] = [
  { id: 0, lang: 'ko', name: '한국어', default: true },
  { id: 1, lang: 'en', name: 'English', default: false },
]

function setup(ignorePreference = false) {
  const video = document.createElement('video')
  // jsdom의 textTracks는 이벤트를 받지 못한다. 비어 있는 목록으로 바꿔 둔다(트랙 모드는 hls.js가 다룬다)
  Object.defineProperty(video, 'textTracks', { value: Object.assign(new EventTarget(), { length: 0 }) })
  const hls = fakeHls(TRACKS.map((t) => ({ ...t })), { ignorePreference })
  let created = false
  const engine = { kind: 'hlsjs', hlsInstance: () => (created ? hls : undefined) } as unknown as PlaybackEngine
  return {
    video,
    hls,
    engine,
    /** engine.load(): 인스턴스를 만들고 미디어를 붙인다(attachMedia가 src를 바꾼다) */
    load() {
      created = true
      video.src = 'blob:fake-media-source'
    },
  }
}

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve))

describe('hls 렌더러 + hls.js', () => {
  it('engine.load() 전에 붙여도 인스턴스가 생기는 즉시 읽어, 고른 언어만 불러온다(DEFAULT 트랙 요청 없음)', async () => {
    const { video, hls, engine, load } = setup()
    const r = createHlsRenderer()
    await r.attach(video, document.createElement('div'), [], engine)
    r.select('EN')
    load()
    await flush() // src가 바뀐 마이크로태스크: 매니페스트 전에 인스턴스를 읽고 DEFAULT를 막는다
    expect(hls.config.subtitlePreference).toBe(NO_SUBTITLE_PREFERENCE)
    hls.manifestParsed()
    expect(hls.config.subtitlePreference).toBe(hls.allSubtitleTracks[1])
    hls.levelLoading()
    await flush()
    expect(hls.subtitleTrack).toBe(1)
    expect(hls.loaded).toEqual([1])
    r.destroy()
  })

  it('매니페스트 전에 인스턴스를 보지 못하면 DEFAULT를 한 번 불러오지만 곧 고른 트랙으로 바꾼다', async () => {
    const { video, hls, engine } = setup()
    const r = createHlsRenderer()
    await r.attach(video, document.createElement('div'), [], engine)
    r.select('EN')
    // 인스턴스가 생겼다는 신호 없이 매니페스트·레벨이 먼저 온 경우(구독 전)
    ;(engine as unknown as { hlsInstance: () => unknown }).hlsInstance = () => hls
    hls.manifestParsed()
    hls.levelLoading()
    video.dispatchEvent(new Event('loadedmetadata'))
    expect(hls.subtitleTrack).toBe(1)
    expect(hls.loaded).toEqual([0, 1])
    r.destroy()
  })

  it('hls.js가 SUBTITLE_TRACKS_UPDATED 직후 DEFAULT 트랙으로 되돌려도 고른 트랙으로 다시 바꾼다', async () => {
    const { video, hls, engine, load } = setup(true)
    load()
    const r = createHlsRenderer()
    await r.attach(video, document.createElement('div'), [], engine)
    r.select('EN')
    hls.manifestParsed()
    hls.levelLoading() // 선호값을 무시하고 ko(DEFAULT)를 고른다
    expect(hls.subtitleTrack).toBe(0)
    await flush()
    expect(hls.subtitleTrack).toBe(1)
    r.destroy()
  })

  it('lang=off면 아무 트랙도 불러오지 않고 표시를 끈다', async () => {
    const { video, hls, engine, load } = setup()
    const r = createHlsRenderer()
    await r.attach(video, document.createElement('div'), [], engine)
    r.select(null)
    load()
    await flush()
    hls.manifestParsed()
    expect(hls.config.subtitlePreference).toBe(NO_SUBTITLE_PREFERENCE)
    hls.levelLoading()
    await flush()
    expect(hls.subtitleTrack).toBe(-1)
    expect(hls.subtitleDisplay).toBe(false)
    expect(hls.loaded).toEqual([])
    r.destroy()
  })

  it('lang=off: 선호값이 무시돼 DEFAULT 트랙이 켜져도 끈다', async () => {
    const { video, hls, engine, load } = setup(true)
    load()
    const r = createHlsRenderer()
    await r.attach(video, document.createElement('div'), [], engine)
    r.select(null)
    hls.manifestParsed()
    hls.levelLoading()
    await flush()
    expect(hls.subtitleTrack).toBe(-1)
    r.destroy()
  })

  it('나중에 언어를 바꾸면 그 트랙으로 바꾼다', async () => {
    const { video, hls, engine, load } = setup()
    load()
    const r = createHlsRenderer()
    await r.attach(video, document.createElement('div'), [], engine)
    r.select('KO')
    hls.manifestParsed()
    hls.levelLoading()
    await flush()
    expect(hls.subtitleTrack).toBe(0)
    r.select('EN')
    expect(hls.subtitleTrack).toBe(1)
    expect(hls.config.subtitlePreference).toBe(hls.allSubtitleTracks[1])
    r.destroy()
  })
})

describe('hls 도우미', () => {
  it('subtitlePreferenceFor: 고른 언어의 트랙 객체, 없거나 끄면 맞지 않는 값', () => {
    expect(subtitlePreferenceFor(TRACKS, 'EN')).toBe(TRACKS[1])
    expect(subtitlePreferenceFor(TRACKS, 'JA')).toBe(NO_SUBTITLE_PREFERENCE)
    expect(subtitlePreferenceFor(TRACKS, null)).toBe(NO_SUBTITLE_PREFERENCE)
  })
  it('textTrackMatches: 언어 태그가 미등록이면 label(NAME)로도 찾는다', () => {
    expect(textTrackMatches({ language: 'en', label: '' }, 'EN')).toBe(true)
    expect(textTrackMatches({ language: 'und', label: 'English' }, 'EN')).toBe(true)
    expect(textTrackMatches({ language: 'en-AU', label: 'English (AU)' }, 'EN')).toBe(false)
    expect(textTrackMatches({ language: '', label: '한국어' }, 'KO')).toBe(true)
    expect(textTrackMatches({ language: 'ko', label: 'English' }, 'JA')).toBe(false)
  })
})
