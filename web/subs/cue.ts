// L3 subs-hud. 자막 세 방식이 같이 쓰는 순수 계산: 큐 ID 읽기, 어긋남, 언어 이름, 보이는 큐 바뀜 추적.
import type { BeaconBody } from '../hud/beacon'
import type { CueEvent, ServiceLanguage, SubsKind } from '../shared/contract'

/** 계약 3절 큐 ID 형식 `c<초 두 자리>` */
const CUE_ID = /^c\d{2,}$/
/** 문장 앞 예정 시각 `[SS.s]` 또는 `[MM:SS.s]` */
const SCHEDULED_MARK = /^\s*\[(?:(\d+):)?(\d+(?:\.\d+)?)\]/

/** 큐 문장 앞의 예정 시각(초). 없으면 null */
export function scheduledMark(text: string): number | null {
  const m = SCHEDULED_MARK.exec(text)
  if (!m) return null
  return Number(m[1] ?? 0) * 60 + Number(m[2])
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

/** 재생목록·TextTrack의 언어 표기(`ko`, `zh-Hans`, `ZH_HANS` …)를 ServiceLanguage로. 모르면 null */
export function toServiceLanguage(tag: string | undefined | null): ServiceLanguage | null {
  if (!tag) return null
  const norm = tag.trim().toLowerCase().replace(/_/g, '-')
  for (const [lang, aliases] of Object.entries(LANG_ALIASES) as [ServiceLanguage, string[]][]) {
    if (norm === lang.toLowerCase().replace(/_/g, '-')) return lang
    if (aliases.includes(norm)) return lang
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
 * activeCues가 바뀔 때마다 부른다. 새로 보인 큐는 cueShown, 사라진 큐는 cueHidden으로 내보낸다.
 * 같은 큐 객체가 계속 보이면 아무것도 내지 않는다.
 */
export class CueDiff {
  private visible = new Set<CueLike>()

  update(
    active: Iterable<CueLike>,
    mediaTime: number,
    at: number,
    emit: (event: CueEvent) => void,
  ): void {
    const next = new Set(active)
    const byStart = (a: CueLike, b: CueLike) => a.startTime - b.startTime
    const hidden = [...this.visible].filter((cue) => !next.has(cue)).sort(byStart)
    const shown = [...next].filter((cue) => !this.visible.has(cue)).sort(byStart)
    this.visible = next
    for (const cue of hidden) emit(cueEvent('cueHidden', cue, mediaTime, at))
    for (const cue of shown) emit(cueEvent('cueShown', cue, mediaTime, at))
  }

  /** 지금 보이는 큐를 모두 숨긴 것으로 내보낸다(언어 끄기·destroy) */
  clear(mediaTime: number, at: number, emit: (event: CueEvent) => void): void {
    this.update([], mediaTime, at, emit)
  }

  get size(): number {
    return this.visible.size
  }
}

function cueEvent(type: CueEvent['type'], cue: CueLike, mediaTime: number, at: number): CueEvent {
  return { type, cueId: cueIdOf(cue), scheduledStart: cue.startTime, mediaTime, at }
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
