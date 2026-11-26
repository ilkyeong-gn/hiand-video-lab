// L3 subs-hud. native·custom이 같이 쓰는 부분: 언어마다 <track kind="subtitles">를 붙이고,
// 고른 언어만 켜서(showing 또는 hidden) cuechange로 보이는 큐를 따라간다.
import type { CueEvent, ServiceLanguage, SubtitleTrackSource } from '../shared/contract'
import { CueTracker, Emitter, LANG_LABEL, LANG_TAG, watchContinuity } from './cue'

/** 이 모듈이 붙인 <track>을 구분하는 표시(data-lab-subs) */
export const TRACK_MARK = 'labSubs'

export interface TrackSetHooks {
  /** 고른 트랙의 보이는 큐가 바뀔 때(그리기용). 언어를 끄면 빈 배열로 한 번 부른다 */
  onActiveCues?(cues: TextTrackCue[], language: ServiceLanguage | null): void
}

export class TrackSet {
  readonly events = new Emitter<CueEvent>()
  private video: HTMLVideoElement | null = null
  private elements = new Map<ServiceLanguage, HTMLTrackElement>()
  private wanted: ServiceLanguage | null = null
  private tracker = new CueTracker()
  private cleanups: Array<() => void> = []

  constructor(
    private readonly mode: 'showing' | 'hidden',
    private readonly hooks: TrackSetHooks = {},
  ) {}

  attach(video: HTMLVideoElement, tracks: SubtitleTrackSource[]): void {
    this.detach()
    this.video = video
    for (const source of tracks) {
      if (this.elements.has(source.language)) continue // 언어당 하나(먼저 온 것)
      const el = video.ownerDocument.createElement('track')
      el.kind = 'subtitles'
      el.srclang = LANG_TAG[source.language]
      el.label = source.source === 'AI' ? `${LANG_LABEL[source.language]} (AI)` : LANG_LABEL[source.language]
      el.src = source.url
      el.dataset[TRACK_MARK] = source.language
      video.appendChild(el)
      el.track.mode = 'disabled'
      const onCueChange = () => this.refresh(source.language)
      el.track.addEventListener('cuechange', onCueChange)
      // VTT를 다 받은 직후 cuechange가 오지 않는 브라우저(일시정지 상태, WebKit)도 지금 보일 큐를 바로 그린다
      el.addEventListener('load', onCueChange)
      this.cleanups.push(() => {
        el.track.removeEventListener('cuechange', onCueChange)
        el.removeEventListener('load', onCueChange)
        el.track.mode = 'disabled'
        el.remove()
      })
      this.elements.set(source.language, el)
    }
    // 탐색·화질 교체(swap)·소스 교체는 큐 상태만 다시 맞추고 이벤트를 내지 않는다(CueTracker)
    this.tracker = new CueTracker(video.currentTime)
    this.cleanups.push(watchContinuity(video, this.tracker, () => this.resync()))
    const onEmptied = () => this.refresh(this.wanted)
    video.addEventListener('emptied', onEmptied)
    // Chromium은 트랙 하나가 showing이 되면 자동 선택으로 첫 자막 트랙까지 켠다(e2e에서 ko·en이 함께 showing).
    // 브라우저나 기본 메뉴가 모드를 바꾸면 고른 상태로 되돌린다. 측정 중 고른 언어는 select()만 정한다
    const onModeChange = () => this.enforceModes()
    video.textTracks.addEventListener('change', onModeChange)
    this.cleanups.push(() => {
      video.removeEventListener('emptied', onEmptied)
      video.textTracks.removeEventListener('change', onModeChange)
    })
    this.select(this.wanted)
  }

  /**
   * 고른 언어만 켠다. null이면 모두 끈다. 없는 언어도 모두 끈 것과 같다.
   * 언어를 바꾸면 큐 상태만 다시 맞춘다. 새 트랙에서 이미 시작한 큐는 어긋남을 재지 않는다
   */
  select(language: ServiceLanguage | null): void {
    this.wanted = language
    if (!this.video) return
    this.enforceModes()
    this.resync()
  }

  /** 고른 언어만 this.mode, 나머지는 disabled. 이미 그렇다면 건드리지 않는다(change 이벤트가 돌지 않게) */
  private enforceModes(): void {
    for (const [lang, el] of this.elements) {
      const mode: TextTrackMode = lang === this.wanted ? this.mode : 'disabled'
      if (el.track.mode !== mode) el.track.mode = mode
    }
  }

  get selected(): ServiceLanguage | null {
    return this.wanted
  }

  get trackElements(): ReadonlyMap<ServiceLanguage, HTMLTrackElement> {
    return this.elements
  }

  /** 고른 트랙에서 지금 보이는 큐를 그린다 */
  private draw(): TextTrackCue[] {
    const el = this.wanted ? this.elements.get(this.wanted) : undefined
    const active = el && el.track.mode !== 'disabled' ? activeCuesOf(el.track) : []
    this.hooks.onActiveCues?.(active, el ? this.wanted : null)
    return active
  }

  /** 연속 재생 중 바뀜: 그리고, 새로 시작한 큐만 CueEvent로 낸다 */
  private refresh(changed: ServiceLanguage | null): void {
    const video = this.video
    if (!video || changed !== this.wanted) return
    this.tracker.update(this.draw(), video.currentTime, performance.now(), this.events.emit)
  }

  /** 불연속 뒤: 그리고, 이벤트 없이 큐 상태만 맞춘다 */
  private resync(): void {
    const video = this.video
    if (!video) return
    this.tracker.resync(this.draw(), video.currentTime)
  }

  detach(): void {
    this.tracker.resync([], this.video?.currentTime ?? 0)
    this.hooks.onActiveCues?.([], null)
    for (const cleanup of this.cleanups.splice(0)) cleanup()
    this.elements.clear()
    this.video = null
  }

  destroy(): void {
    this.detach()
    this.events.clear()
  }
}

export function activeCuesOf(track: TextTrack): TextTrackCue[] {
  const list = track.activeCues
  if (!list) return []
  const cues: TextTrackCue[] = []
  for (let i = 0; i < list.length; i++) {
    const cue = list[i]
    if (cue) cues.push(cue)
  }
  return cues.sort((a, b) => a.startTime - b.startTime)
}
