// L3 subs-hud. 자막 세 방식이 같이 쓰는 부분: 큐 ID·예정 시각 읽기, 어긋남, 언어 이름, 보이는 큐 추적.
import type { BeaconBody } from '../hud/beacon'
import type { CueEvent, ServiceLanguage, SubsKind } from '../shared/contract'

/** 계약 3절 큐 ID 형식 `c<초 두 자리>` */
const CUE_ID = /^c\d{2,}$/
/** 문장 앞 예정 시각 `[SS.s]`, `[MM:SS.s]`, `[HH:MM:SS.s]` */
const SCHEDULED_MARK = /^\s*\[((?:\d+:){0,2}\d+(?:\.\d+)?)\]/

/** 큐 문장 앞의 예정 시각(초). 없으면 null */
export function scheduledMark(text: string): number | null {
  const m = SCHEDULED_MARK.exec(text)
  if (!m) return null
  return m[1]!.split(':').reduce((acc, part) => acc * 60 + Number(part), 0)
}

/**
 * 큐의 예정 시각(초). 문장 앞 `[SS.s]`(자막을 만든 사람이 적은 시각)가 있으면 그 값, 없으면 cue.startTime.
 * X-TIMESTAMP-MAP·TS PTS 오류로 엔진이 큐 시간을 통째로 옮겨도 어긋남이 드러나게 한다.
 */
export function scheduledStartOf(cue: { startTime: number; text?: string }): number {
  const mark = cue.text == null ? null : scheduledMark(cue.text)
  return mark ?? cue.startTime
}

/**
 * VTT 큐 ID를 읽는다. VTT 파일에 적힌 `c04` 같은 ID가 그대로 오면 쓰고,
 * hls.js가 불연속 구간에서 붙이는 `hlsjscc<n>_` 접두를 떼며,
 * ID가 없거나 엔진이 만든 해시뿐이면 문장 앞 `[SS.s]`에서 `c<SS>`를 만든다.
 * 그것도 없으면 시작 시각으로 `t<초>`를 만든다.
 */
export function cueIdOf(cue: { id?: string; startTime: number; text?: string }): string {
  const raw = (cue.id ?? '').replace(/^hlsjscc\d+_/, '').trim()
  if (CUE_ID.test(raw)) return raw
  const mark = cue.text == null ? null : scheduledMark(cue.text)
  if (mark != null) return `c${String(Math.floor(mark)).padStart(2, '0')}`
  if (raw) return raw
  return `t${cue.startTime.toFixed(3)}`
}

/** offsetMs = (mediaTime − scheduledStart) × 1000, 정수 ms */
export function cueOffsetMs(mediaTime: number, scheduledStart: number): number {
  return Math.round((mediaTime - scheduledStart) * 1000)
}

/** CueEvent → 비콘 본문(run·session·t는 BeaconSender 쪽에서 붙인다) */
export function cueBeaconBody(
  event: CueEvent,
  renderer: SubsKind,
): Extract<BeaconBody, { type: 'cue' }> {
  return {
    type: 'cue',
    phase: event.type === 'cueShown' ? 'shown' : 'hidden',
    cueId: event.cueId,
    scheduledStart: event.scheduledStart,
    offsetMs: cueOffsetMs(event.mediaTime, event.scheduledStart),
    renderer,
    mediaTime: event.mediaTime,
  }
}

// ── 언어 ────────────────────────────────────────────────────────────────────

/** BCP 47 태그(`<track srclang>`, `lang` 속성) */
export const LANG_TAG: Record<ServiceLanguage, string> = {
  KO: 'ko',
  EN: 'en',
  JA: 'ja',
  ZH_HANS: 'zh-Hans',
  ZH_HANT: 'zh-Hant',
  ES: 'es',
}

/** 사람이 읽는 이름(메뉴·`<track label>`) */
export const LANG_LABEL: Record<ServiceLanguage, string> = {
  KO: '한국어',
  EN: 'English',
  JA: '日本語',
  ZH_HANS: '简体中文',
  ZH_HANT: '繁體中文',
  ES: 'Español',
}

const LANG_ALIASES: Record<ServiceLanguage, string[]> = {
  KO: ['ko', 'ko-kr', 'kor'],
  EN: ['en', 'en-us', 'en-gb', 'eng'],
  JA: ['ja', 'ja-jp', 'jpn'],
  ZH_HANS: ['zh-hans', 'zh-hans-cn', 'zh-cn', 'zh-sg', 'zh', 'chi', 'zho'],
  ZH_HANT: ['zh-hant', 'zh-hant-tw', 'zh-tw', 'zh-hk', 'zh-mo'],
  ES: ['es', 'es-es', 'es-419', 'es-mx', 'spa'],
}

/**
 * 재생목록·TextTrack의 언어 표기(`ko`, `zh-Hans`, `ZH_HANS` …)나 이름(`한국어`, `English` …)을 ServiceLanguage로.
 * 모르면 null
 */
export function toServiceLanguage(tag: string | undefined | null): ServiceLanguage | null {
  if (!tag) return null
  const norm = tag.trim().toLowerCase().replace(/_/g, '-')
  for (const [lang, aliases] of Object.entries(LANG_ALIASES) as [ServiceLanguage, string[]][]) {
    if (norm === lang.toLowerCase().replace(/_/g, '-')) return lang
    if (aliases.includes(norm)) return lang
    if (norm === LANG_LABEL[lang].toLowerCase()) return lang
  }
  return null
}

// ── 보이는 큐 바뀜 추적 ─────────────────────────────────────────────────────

export interface CueLike {
  id?: string
  startTime: number
  endTime: number
  text?: string
}

/**
 * 보이는 큐를 따라가며 CueEvent를 낸다. 어긋남은 연속 재생 중에 큐가 새로 시작될 때만 잰다.
 *
 * - update: 연속 재생 중 activeCues가 바뀔 때. 기준 시각(anchor) 뒤에 시작한 큐가 새로 보이면 cueShown,
 *   그렇게 알린 큐가 사라지면 cueHidden. 기준 시각 전에 시작한 큐(탐색·화질 교체·언어 전환 뒤 중간부터
 *   다시 보인 큐, 늦게 불러온 트랙의 이미 지난 큐)는 이벤트 없이 받아들인다.
 * - suspend: 탐색·소스 교체(seeking·emptied)가 시작될 때. resync 전까지 이벤트를 내지 않는다.
 * - resync: 다시 맞출 때(seeked·loadeddata·playing·언어 고르기·붙이기). 지금 보이는 큐를 이벤트 없이 받아들이고
 *   기준 시각을 지금으로 옮긴다.
 */
export class CueTracker {
  private visible = new Set<CueLike>()
  private announced = new Set<CueLike>()
  private anchor = 0
  private paused = false

  constructor(mediaTime = 0) {
    this.anchor = mediaTime
  }

  update(active: Iterable<CueLike>, mediaTime: number, at: number, emit: (event: CueEvent) => void): void {
    const next = new Set(active)
    if (this.paused) {
      this.visible = next
      return
    }
    const byStart = (a: CueLike, b: CueLike) => a.startTime - b.startTime
    const hidden = [...this.visible].filter((cue) => !next.has(cue)).sort(byStart)
    const shown = [...next].filter((cue) => !this.visible.has(cue)).sort(byStart)
    this.visible = next
    for (const cue of hidden) {
      if (this.announced.delete(cue)) emit(cueEvent('cueHidden', cue, mediaTime, at))
    }
    for (const cue of shown) {
      if (cue.startTime <= this.anchor) continue // 재진입: 이미 지난 시작 시각으로 어긋남을 재지 않는다
      this.announced.add(cue)
      emit(cueEvent('cueShown', cue, mediaTime, at))
    }
  }

  suspend(): void {
    this.paused = true
    this.announced.clear()
  }

  resync(active: Iterable<CueLike>, mediaTime: number): void {
    this.visible = new Set(active)
    this.announced.clear()
    this.anchor = mediaTime
    this.paused = false
  }

  get suspended(): boolean {
    return this.paused
  }

  get size(): number {
    return this.visible.size
  }
}

function cueEvent(type: CueEvent['type'], cue: CueLike, mediaTime: number, at: number): CueEvent {
  return { type, cueId: cueIdOf(cue), scheduledStart: scheduledStartOf(cue), mediaTime, at }
}

/**
 * 비디오의 불연속을 CueTracker에 알린다. seeking·emptied면 멈추고,
 * seeked, 또는 멈춘 뒤의 loadeddata·playing(탐색 중이 아닐 때)에서 다시 맞춘다. 돌려받은 함수로 푼다.
 */
export function watchContinuity(
  video: HTMLVideoElement,
  tracker: CueTracker,
  resync: () => void,
): () => void {
  const onBreak = () => tracker.suspend()
  const onSeeked = () => {
    if (!video.seeking) resync()
  }
  const onReady = () => {
    if (tracker.suspended && !video.seeking) resync()
  }
  const pairs: Array<[string, () => void]> = [
    ['seeking', onBreak],
    ['emptied', onBreak],
    ['seeked', onSeeked],
    ['loadeddata', onReady],
    ['playing', onReady],
  ]
  for (const [name, fn] of pairs) video.addEventListener(name, fn)
  return () => {
    for (const [name, fn] of pairs) video.removeEventListener(name, fn)
  }
}

/** 리스너 묶음 */
export class Emitter<T> {
  private listeners = new Set<(event: T) => void>()

  on(listener: (event: T) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  emit = (event: T): void => {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch (err) {
        console.error('[subs] listener failed', err)
      }
    }
  }

  clear(): void {
    this.listeners.clear()
  }
}
