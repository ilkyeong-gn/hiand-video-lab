// L3 subs-hud. subs=hls: 재생목록의 자막 렌디션(EXT-X-MEDIA TYPE=SUBTITLES)을 쓴다. master-subs.m3u8이 필요하다.
// - hls.js 엔진: engine.hlsInstance()의 subtitleTracks·subtitleTrack으로 고른다. hls.js가 <track>을 만들어 'showing'으로 둔다.
// - 그 밖(iOS 기본 HLS): video.textTracks에 생기는 HLS 자막 트랙 중 고른 언어만 'showing'으로 둔다.
// 어느 쪽이든 'showing'인 트랙의 cuechange로 CueEvent를 낸다. 그리기는 브라우저 기본 렌더러가 한다.
import type { CueEvent, PlaybackEngine, ServiceLanguage, SubtitleRenderer, SubtitleTrackSource } from '../shared/contract'
import { CueDiff, Emitter, toServiceLanguage } from './cue'
import { TRACK_MARK, activeCuesOf } from './tracks'

/** hls.js에서 쓰는 부분만. hls.js를 이 모듈이 직접 가져오지 않게 모양으로만 본다 */
export interface HlsSubtitleApi {
  subtitleTracks: ReadonlyArray<{ id?: number; lang?: string; name?: string; attrs?: Record<string, unknown> }>
  subtitleTrack: number
  subtitleDisplay: boolean
  on(event: string, listener: (...args: unknown[]) => void): void
  off(event: string, listener: (...args: unknown[]) => void): void
}

const HLS_EVENTS = ['hlsManifestParsed', 'hlsSubtitleTracksUpdated'] as const

export function asHlsSubtitleApi(value: unknown): HlsSubtitleApi | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<HlsSubtitleApi>
  return Array.isArray(v.subtitleTracks) && typeof v.on === 'function' && typeof v.off === 'function'
    ? (v as HlsSubtitleApi)
    : null
}

/** 재생목록의 자막 트랙 목록에서 언어에 맞는 번호. 없으면 -1 */
export function findSubtitleTrackIndex(
  tracks: HlsSubtitleApi['subtitleTracks'],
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

function isSubtitleTrack(track: TextTrack): boolean {
  return track.kind === 'subtitles' || track.kind === 'captions'
}

/** 이 렌더러가 다루는 트랙: 다른 방식(native·custom)이 붙인 <track>은 뺀다 */
function ownedByOtherRenderer(video: HTMLVideoElement, track: TextTrack): boolean {
  for (const el of video.querySelectorAll('track')) {
    if (el.track === track) return TRACK_MARK in el.dataset
  }
  return false
}

export function createHlsRenderer(): SubtitleRenderer {
  const events = new Emitter<CueEvent>()
  const diff = new CueDiff()
  const cleanups: Array<() => void> = []
  const watched = new Set<TextTrack>()
  let video: HTMLVideoElement | null = null
  let hls: HlsSubtitleApi | null = null
  let wanted: ServiceLanguage | null = null

  const candidates = (): TextTrack[] => {
    if (!video) return []
    const list: TextTrack[] = []
    for (let i = 0; i < video.textTracks.length; i++) {
      const t = video.textTracks[i]
      if (t && isSubtitleTrack(t) && !ownedByOtherRenderer(video, t)) list.push(t)
    }
    return list
  }

  const refresh = () => {
    if (!video) return
    const active = candidates()
      .filter((t) => t.mode === 'showing')
      .flatMap((t) => activeCuesOf(t))
    diff.update(active, video.currentTime, performance.now(), events.emit)
  }

  const watch = () => {
    for (const t of candidates()) {
      if (watched.has(t)) continue
      watched.add(t)
      t.addEventListener('cuechange', refresh)
      cleanups.push(() => t.removeEventListener('cuechange', refresh))
    }
  }

  const apply = () => {
    if (!video) return
    if (hls) {
      hls.subtitleDisplay = wanted !== null
      const index = findSubtitleTrackIndex(hls.subtitleTracks, wanted)
      if (hls.subtitleTrack !== index) hls.subtitleTrack = index
    } else {
      // iOS 기본 HLS: 고른 언어의 첫 트랙만 보이고 나머지는 끈다
      let picked = false
      for (const t of candidates()) {
        const match = !picked && wanted !== null && toServiceLanguage(t.language || t.label) === wanted
        if (match) picked = true
        const mode: TextTrackMode = match ? 'showing' : 'disabled'
        if (t.mode !== mode) t.mode = mode
      }
    }
    watch()
    refresh()
  }

  return {
    kind: 'hls',
    async attach(
      el: HTMLVideoElement,
      _overlay: HTMLElement,
      _tracks: SubtitleTrackSource[],
      engine?: PlaybackEngine,
    ) {
      for (const cleanup of cleanups.splice(0)) cleanup() // 다시 붙이면 앞의 연결을 푼다
      watched.clear()
      video = el
      hls = asHlsSubtitleApi(engine?.hlsInstance?.())
      if (hls) {
        const api = hls
        for (const name of HLS_EVENTS) {
          api.on(name, apply)
          cleanups.push(() => api.off(name, apply))
        }
      }
      const tt = el.textTracks
      const onTracks = () => apply()
      // 트랙 모드가 바뀌면 보이는 큐도 바뀐다. iOS 기본 HLS에서는 브라우저 자동 선택이 다른 트랙을 켜도
      // 고른 언어로 되돌린다(apply는 다를 때만 모드를 바꾼다). hls.js는 subtitleTrack이 같으면 건드리지 않는다
      const onModeChange = () => (hls ? refresh() : apply())
      tt.addEventListener('addtrack', onTracks)
      tt.addEventListener('removetrack', onTracks)
      tt.addEventListener('change', onModeChange)
      el.addEventListener('seeked', refresh)
      cleanups.push(() => {
        tt.removeEventListener('addtrack', onTracks)
        tt.removeEventListener('removetrack', onTracks)
        tt.removeEventListener('change', onModeChange)
        el.removeEventListener('seeked', refresh)
      })
      apply()
    },
    select(language) {
      wanted = language
      apply()
    },
    on: (listener) => events.on(listener),
    destroy() {
      if (video) diff.clear(video.currentTime, performance.now(), events.emit)
      for (const cleanup of cleanups.splice(0)) cleanup()
      watched.clear()
      events.clear()
      video = null
      hls = null
    },
  }
}
