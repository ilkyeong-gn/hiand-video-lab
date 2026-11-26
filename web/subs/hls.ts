// L3 subs-hud. subs=hls: 재생목록의 자막 렌디션(EXT-X-MEDIA TYPE=SUBTITLES)을 쓴다. master-subs.m3u8이 필요하다.
// - hls.js 엔진: engine.hlsInstance()의 subtitleTracks·subtitleTrack으로 고른다. hls.js가 <track>을 만들어 'showing'으로 둔다.
// - 그 밖(iOS 기본 HLS): video.textTracks에 생기는 HLS 자막 트랙 중 고른 언어만 'showing'으로 둔다.
// 어느 쪽이든 'showing'인 트랙의 cuechange로 CueEvent를 낸다. 그리기는 브라우저 기본 렌더러가 한다.
// attach는 engine.load() 앞이든 뒤든 된다. hls.js 인스턴스는 쓸 때마다 engine.hlsInstance()로 다시 읽는다.
import type { CueEvent, PlaybackEngine, ServiceLanguage, SubtitleRenderer, SubtitleTrackSource } from '../shared/contract'
import { CueTracker, Emitter, toServiceLanguage, watchContinuity } from './cue'
import { TRACK_MARK, activeCuesOf } from './tracks'

export interface HlsSubtitleTrackInfo {
  id?: number
  lang?: string
  name?: string
  attrs?: Record<string, unknown>
}

/** hls.js에서 쓰는 부분만. hls.js를 이 모듈이 직접 가져오지 않게 모양으로만 본다 */
export interface HlsSubtitleApi {
  /** 지금 화질의 자막 그룹에 든 트랙. subtitleTrack은 이 목록의 번호다 */
  subtitleTracks: ReadonlyArray<HlsSubtitleTrackInfo>
  /** 재생목록의 모든 자막 트랙(매니페스트를 읽은 직후부터 있다) */
  allSubtitleTracks?: ReadonlyArray<HlsSubtitleTrackInfo>
  subtitleTrack: number
  subtitleDisplay: boolean
  config?: { subtitlePreference?: unknown }
  on(event: string, listener: (...args: unknown[]) => void): void
  off(event: string, listener: (...args: unknown[]) => void): void
}

/**
 * 어떤 트랙과도 맞지 않는 선호값. hls.js(1.7.4)는 subtitlePreference가 없으면 SUBTITLE_TRACKS_UPDATED 직후
 * DEFAULT=YES 트랙을 골라 불러온다. 끄거나 재생목록에 없는 언어를 고르면 이 값을 둬서 아무것도 불러오지 않게 한다
 */
export const NO_SUBTITLE_PREFERENCE = Object.freeze({ name: '\u0000video-lab:subtitles-off' })

export function asHlsSubtitleApi(value: unknown): HlsSubtitleApi | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<HlsSubtitleApi>
  return Array.isArray(v.subtitleTracks) && typeof v.on === 'function' && typeof v.off === 'function'
    ? (v as HlsSubtitleApi)
    : null
}

/** 재생목록의 자막 트랙 목록에서 언어에 맞는 번호. 없으면 -1 */
export function findSubtitleTrackIndex(
  tracks: ReadonlyArray<HlsSubtitleTrackInfo>,
  language: ServiceLanguage | null,
): number {
  if (!language) return -1
  return tracks.findIndex(
    (t) =>
      toServiceLanguage(t.lang) === language ||
      toServiceLanguage(typeof t.attrs?.LANGUAGE === 'string' ? t.attrs.LANGUAGE : null) === language ||
      toServiceLanguage(t.name) === language,
  )
}

/**
 * hls.js config.subtitlePreference에 둘 값. 고른 언어의 트랙 객체 자체를 주면 hls.js가 그 트랙을 정확히 고른다
 * (findMatchingOption이 같은 객체를 먼저 찾는다). 끄거나 없는 언어면 NO_SUBTITLE_PREFERENCE
 */
export function subtitlePreferenceFor(
  allTracks: ReadonlyArray<HlsSubtitleTrackInfo>,
  language: ServiceLanguage | null,
): object {
  const index = findSubtitleTrackIndex(allTracks, language)
  return index >= 0 ? (allTracks[index] as object) : NO_SUBTITLE_PREFERENCE
}

/** TextTrack이 고른 언어인지. 언어 태그가 비었거나 모르는 값(und, en-au …)이면 label(NAME)로도 본다 */
export function textTrackMatches(track: { language: string; label: string }, language: ServiceLanguage): boolean {
  return toServiceLanguage(track.language) === language || toServiceLanguage(track.label) === language
}

const SUBS_EVENTS = {
  manifestParsed: 'hlsManifestParsed',
  tracksUpdated: 'hlsSubtitleTracksUpdated',
  trackSwitch: 'hlsSubtitleTrackSwitch',
} as const

function isSubtitleTrack(track: TextTrack): boolean {
  return track.kind === 'subtitles' || track.kind === 'captions'
}

/** 다른 방식(native·custom)이 붙인 <track>인지 */
function ownedByOtherRenderer(video: HTMLVideoElement, track: TextTrack): boolean {
  for (const el of video.querySelectorAll('track')) {
    if (el.track === track) return TRACK_MARK in el.dataset
  }
  return false
}

export function createHlsRenderer(): SubtitleRenderer {
  const events = new Emitter<CueEvent>()
  const cleanups: Array<() => void> = []
  const watched = new Set<TextTrack>()
  let tracker = new CueTracker()
  let video: HTMLVideoElement | null = null
  let engine: PlaybackEngine | undefined
  let wanted: ServiceLanguage | null = null
  let subscribed: HlsSubtitleApi | null = null
  let unsubscribe: (() => void) | null = null
  let applyQueued = false

  const currentHls = (): HlsSubtitleApi | null => asHlsSubtitleApi(engine?.hlsInstance?.())

  const candidates = (): TextTrack[] => {
    if (!video) return []
    const list: TextTrack[] = []
    for (let i = 0; i < video.textTracks.length; i++) {
      const t = video.textTracks[i]
      if (t && isSubtitleTrack(t) && !ownedByOtherRenderer(video, t)) list.push(t)
    }
    return list
  }

  const activeCues = () =>
    candidates()
      .filter((t) => t.mode === 'showing')
      .flatMap((t) => activeCuesOf(t))

  /** 연속 재생 중 바뀜: 새로 시작한 큐만 낸다 */
  const refresh = () => {
    if (video) tracker.update(activeCues(), video.currentTime, performance.now(), events.emit)
  }
  /** 불연속 뒤: 이벤트 없이 큐 상태만 맞춘다 */
  const resync = () => {
    if (video) tracker.resync(activeCues(), video.currentTime)
  }

  const watch = () => {
    for (const t of candidates()) {
      if (watched.has(t)) continue
      watched.add(t)
      t.addEventListener('cuechange', refresh)
      cleanups.push(() => t.removeEventListener('cuechange', refresh))
    }
  }

  /** hls.js가 자기 순서대로 트랙을 바꾼 뒤(같은 호출 안에서 setSubtitleTrack) 고른 트랙을 다시 적용한다 */
  const queueApply = () => {
    if (applyQueued) return
    applyQueued = true
    queueMicrotask(() => {
      applyQueued = false
      apply()
    })
  }

  const subscribe = (hls: HlsSubtitleApi | null) => {
    if (hls === subscribed) return
    unsubscribe?.()
    unsubscribe = null
    subscribed = hls
    if (!hls) return
    // 매니페스트를 읽은 직후(레벨을 불러오기 전) 선호값을 둬야 hls.js가 DEFAULT 트랙을 불러오지 않는다
    const onManifest = () => apply()
    hls.on(SUBS_EVENTS.manifestParsed, onManifest)
    hls.on(SUBS_EVENTS.tracksUpdated, queueApply)
    hls.on(SUBS_EVENTS.trackSwitch, queueApply)
    unsubscribe = () => {
      hls.off(SUBS_EVENTS.manifestParsed, onManifest)
      hls.off(SUBS_EVENTS.tracksUpdated, queueApply)
      hls.off(SUBS_EVENTS.trackSwitch, queueApply)
    }
  }

  function apply(): void {
    if (!video) return
    const hls = currentHls()
    subscribe(hls)
    if (hls) {
      if (hls.config) hls.config.subtitlePreference = subtitlePreferenceFor(hls.allSubtitleTracks ?? hls.subtitleTracks, wanted)
      if (hls.subtitleDisplay !== (wanted !== null)) hls.subtitleDisplay = wanted !== null
      const index = findSubtitleTrackIndex(hls.subtitleTracks, wanted)
      if (hls.subtitleTrack !== index) hls.subtitleTrack = index
    } else {
      // iOS 기본 HLS: 고른 언어의 첫 트랙만 보이고 나머지는 끈다
      let picked = false
      for (const t of candidates()) {
        const match = !picked && wanted !== null && textTrackMatches(t, wanted)
        if (match) picked = true
        const mode: TextTrackMode = match ? 'showing' : 'disabled'
        if (t.mode !== mode) t.mode = mode
      }
    }
    watch()
  }

  return {
    kind: 'hls',
    async attach(
      el: HTMLVideoElement,
      _overlay: HTMLElement,
      _tracks: SubtitleTrackSource[],
      eng?: PlaybackEngine,
    ) {
      for (const cleanup of cleanups.splice(0)) cleanup() // 다시 붙이면 앞의 연결을 푼다
      watched.clear()
      video = el
      engine = eng
      tracker = new CueTracker(el.currentTime)
      const tt = el.textTracks
      // hls.js 인스턴스는 load() 안에서 생긴다. attachMedia가 src(MMS면 <source>)를 바꾸는 순간 다시 읽는다.
      // loadstart는 매니페스트 응답보다 늦을 수 있어(Chromium 측정) 그 전에 DEFAULT 트랙이 골라진다.
      // MutationObserver는 load()의 동기 코드 직후 마이크로태스크로 돌아 매니페스트보다 앞선다
      const onMedia = () => apply()
      const observer = new MutationObserver(onMedia)
      observer.observe(el, { attributes: true, attributeFilter: ['src'], childList: true })
      cleanups.push(() => observer.disconnect())
      const onTracks = () => {
        apply()
        refresh()
      }
      // 트랙 모드가 바뀌면 보이는 큐도 바뀐다. iOS 기본 HLS에서는 브라우저 자동 선택이 다른 트랙을 켜도
      // 고른 언어로 되돌린다(apply는 다를 때만 모드를 바꾼다)
      const onModeChange = () => {
        if (!currentHls()) apply()
        refresh()
      }
      tt.addEventListener('addtrack', onTracks)
      tt.addEventListener('removetrack', onTracks)
      tt.addEventListener('change', onModeChange)
      el.addEventListener('loadstart', onMedia)
      el.addEventListener('loadedmetadata', onMedia)
      cleanups.push(
        watchContinuity(el, tracker, resync),
        () => {
          tt.removeEventListener('addtrack', onTracks)
          tt.removeEventListener('removetrack', onTracks)
          tt.removeEventListener('change', onModeChange)
          el.removeEventListener('loadstart', onMedia)
          el.removeEventListener('loadedmetadata', onMedia)
        },
        () => subscribe(null),
      )
      apply()
      resync()
    },
    /** 언어를 바꾸면 큐 상태만 다시 맞춘다. 새 트랙에서 이미 시작한 큐는 어긋남을 재지 않는다 */
    select(language) {
      wanted = language
      apply()
      resync()
    },
    on: (listener) => events.on(listener),
    destroy() {
      for (const cleanup of cleanups.splice(0)) cleanup()
      watched.clear()
      events.clear()
      video = null
      engine = undefined
    },
  }
}
