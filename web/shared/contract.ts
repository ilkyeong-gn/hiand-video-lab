// 레인 사이의 계약(타입만). 감독자 소유 — 레인은 고치지 않는다. 바꿔야 하면 감독자에게 질문한다.
// 설명은 CONTRACT.md, 배경은 docs/demo-design.md 4.3절.

export type Height = 1080 | 720 | 480 | 360
export type EngineKind = 'native' | 'hlsjs' | 'hlsjs-mms' | 'swap'
export type SubsKind = 'none' | 'native' | 'custom' | 'hls' | 'frame' // frame: 2026-11-26 P3 추가(프레임 시계로 그리는 custom)
export type MediaSource = 'pattern' | 'tos'
export type Ladder = '2' | '4'
export type Segments = 'fmp4' | 'ts'
export type ServiceLanguage = 'KO' | 'EN' | 'JA' | 'ZH_HANS' | 'ZH_HANT' | 'ES'
export type ProfileName = 'none' | 'steady-10m' | 'step-down' | 'outage' | 'lte-trace'

/** /lab.html 쿼리. 빠진 값은 기본값(괄호)을 쓴다. */
export interface LabParams {
  engine: EngineKind // (native)
  src: MediaSource // (pattern)
  ladder: Ladder // (4)
  segments: Segments // (fmp4)
  subs: SubsKind // (custom)
  lang: ServiceLanguage | null // (KO). 'off'이면 null
  profile: ProfileName // (none). origin이 쿼리 profile로 대역폭을 정한다
  content: string // (demo). /api/contents/:content
  run: string // (dev). 결과 묶음 ID. 실험 조건마다 달라야 한다, 예: E5-hlsjs-ladder2-stepdown-sim27-r1
  /** (saved). 'saved'면 localStorage의 화질을 쓴다(E7). ABR 실험 링크는 'auto'를 명시해 저장값이 섞이지 않게 한다. 2026-11-26 추가 */
  quality?: 'saved' | LevelChoice
  /** (false). hls.js capLevelToPlayerSize. session 비콘에 남겨 조건을 구분한다. 2026-11-26 추가 */
  cap?: boolean
}

// ── 재생 방식 (L2 player가 구현) ────────────────────────────────────────────

export interface Level {
  index: number // 엔진 안의 번호
  height: Height
  bitrate: number // bps, 재생목록의 BANDWIDTH
}

export type LevelChoice = 'auto' | Height

export interface PlaybackSource {
  master: string // 예: /media/pattern/ladder-4/fmp4/master.m3u8
  variants?: Partial<Record<Height, string>> // swap 엔진용 화질별 단일 재생목록 (master-1080p.m3u8 …)
}

export type EngineEvent =
  | { type: 'levelSwitched'; height: number; auto: boolean; at: number }
  | { type: 'stall'; phase: 'start' | 'end'; at: number; durationMs?: number }
  | { type: 'error'; fatal: boolean; detail: string; at: number }

export interface PlaybackEngine {
  readonly kind: EngineKind
  load(video: HTMLVideoElement, source: PlaybackSource): Promise<void>
  /** 재생목록에 실제로 있는 화질. 메뉴는 이것으로 그린다. native는 알 수 없으면 빈 배열 */
  levels(): Level[]
  currentChoice(): LevelChoice
  /** smooth: 다음 세그먼트부터(hls.js nextLevel), immediate: 버퍼를 비우고 바로(hls.js currentLevel) */
  setLevel(choice: LevelChoice, mode?: 'smooth' | 'immediate'): void
  on(listener: (event: EngineEvent) => void): () => void
  /** hls.js 엔진만 Hls 인스턴스를 준다(L3의 hls 자막 방식이 subtitleTracks를 쓰기 위해). 나머지는 undefined */
  hlsInstance?(): unknown
  destroy(): void
}

// ── 자막 표시 (L3 subs-hud가 구현) ──────────────────────────────────────────

export interface SubtitleTrackSource {
  language: ServiceLanguage
  url: string // WebVTT
  source: 'UPLOADED' | 'AI'
}

export interface CueEvent {
  type: 'cueShown' | 'cueHidden'
  cueId: string
  scheduledStart: number // 초, 큐 시작 시각
  mediaTime: number // 초, 표시·숨김 순간의 video.currentTime
  at: number // performance.now()
}

export interface SubtitleRenderer {
  readonly kind: Exclude<SubsKind, 'none'>
  /** overlay는 custom 방식이 그리는 자리. hls 방식은 engine.hlsInstance()를 쓴다 */
  attach(
    video: HTMLVideoElement,
    overlay: HTMLElement,
    tracks: SubtitleTrackSource[],
    engine?: PlaybackEngine,
  ): Promise<void>
  select(language: ServiceLanguage | null): void
  on(listener: (event: CueEvent) => void): () => void
  destroy(): void
}

// ── 측정 (HUD·비콘은 L3, 이벤트를 모아 보내는 조립은 L2) ─────────────────────

export interface BeaconBase {
  run: string
  session: string // 페이지 열 때마다 새로. hls.js CMCD sid와 같은 값
  t: number // Date.now()
  mediaTime?: number
}

export type BeaconEvent = BeaconBase &
  (
    | { type: 'session'; ua: string; dpr: number; screen: string; params: LabParams }
    | { type: 'firstFrame'; ms: number }
    | { type: 'stall'; phase: 'start' | 'end'; durationMs?: number }
    | { type: 'levelRequested'; choice: LevelChoice; mode: 'smooth' | 'immediate' }
    | { type: 'levelSwitched'; height: number; auto: boolean; reportedBy: 'engine' | 'videoHeight' }
    | { type: 'cue'; phase: 'shown' | 'hidden'; cueId: string; scheduledStart: number; offsetMs: number; renderer: SubsKind }
    | { type: 'droppedFrames'; dropped: number; total: number }
    | { type: 'saved'; key: string; value: string }
    | { type: 'error'; fatal: boolean; detail: string }
    | { type: 'note'; text: string }
  )

/** 비콘 전송. navigator.sendBeacon('/beacon', JSON 한 줄) */
export interface BeaconSender {
  send(event: BeaconEvent): void
}

/** 화면 위 HUD */
export interface HudSink {
  setRow(key: string, value: string): void
  log(event: BeaconEvent): void
}

// ── 선택값 저장 키 (localStorage) ───────────────────────────────────────────

export const STORAGE_KEYS = {
  quality: 'video-lab.quality', // LevelChoice 문자열: 'auto' | '1080' | '720' …
  subtitleLang: 'video-lab.subtitle-lang', // ServiceLanguage | 'off'
} as const
