// L2 player 소유. /lab.html 조립: 쿼리(LabParams) → 엔진·자막·HUD·비콘을 끼워 맞춘다.
// L3(web/subs, web/hud)는 있으면 쓰고 없으면 그 기능만 끈다(l3.ts).
import { createEngine } from '../player/index.ts'
import {
  type BeaconBase,
  type BeaconEvent,
  type BeaconSender,
  type HudSink,
  type LabParams,
  type LevelChoice,
  type PlaybackEngine,
  type ServiceLanguage,
  STORAGE_KEYS,
  type SubtitleRenderer,
  type SubtitleTrackSource,
} from '../shared/contract.ts'
import { type AutopilotAction, formatActions, parseAutopilot, parseHolds } from './autopilot.ts'
import { createFullscreen, type FullscreenMode, fullscreenCapabilities, parseFullscreenMode } from './fullscreen.ts'
import { cueEventToBeacon, engineEventToBeacon, epochMs, levelReporter } from './beacon.ts'
import { type L3Modules, loadL3 } from './l3.ts'
import { DroppedFramesReporter, FirstFrameTimer, isAutoplayBlocked, playErrorDetail } from './metrics.ts'
import { hasExplicitLanguage, parseLabParams, playbackSourceFor } from './params.ts'
import { initialQuality, parseStoredLanguage, readStored, writeStored } from './storage.ts'

type Mode = 'smooth' | 'immediate'
type Orientation = 'landscape' | 'portrait' | 'auto'

/** e2e와 손 확인용. 비콘으로 보낸 것과 같은 이벤트를 모은다 */
export interface LabDebug {
  params: LabParams
  session: string
  engine: PlaybackEngine
  video: HTMLVideoElement
  events: BeaconEvent[]
  l3Missing: string[]
  ready: boolean
}

declare global {
  interface Window {
    /** 앱 셸(L4)의 JS 채널. 앱 밖이면 없다 */
    VideoLab?: { postMessage(message: string): void }
    __lab?: LabDebug
  }
}

const query = new URLSearchParams(location.search)
const params = parseLabParams(query)
const cap = params.cap ?? false
const session = newSessionId()
const engine = createEngine(params.engine, {
  capLevelToPlayerSize: cap,
  cmcd: { sessionId: session, contentId: params.content },
})
const manualLevels = engine.kind !== 'native'

const ui = buildUi()
const video = ui.video
const events: BeaconEvent[] = []
let hud: HudSink | undefined
let beacon: BeaconSender | undefined
let renderer: SubtitleRenderer | null = null

const stats = { engineHeight: 0, stallCount: 0, stallMs: 0 }
const firstFrame = new FirstFrameTimer()
const frames = new DroppedFramesReporter(
  () => {
    const quality = video.getVideoPlaybackQuality?.()
    return quality ? { dropped: quality.droppedVideoFrames, total: quality.totalVideoFrames } : null
  },
  (counts) => record({ ...base(), type: 'droppedFrames', dropped: counts.dropped, total: counts.total }),
)
/** 엔진이 fatal 오류를 냈다. 재생을 시작하지 않고, 화면의 오류 문구를 다른 안내로 덮지 않는다 */
let fatalError: string | null = null

const debug: LabDebug = { params, session, engine, video, events, l3Missing: [], ready: false }
window.__lab = debug

void main()

async function main(): Promise<void> {
  const l3 = await loadL3()
  debug.l3Missing = l3.missing
  hud = safeCall(() => l3.createHud?.(ui.hud), 'createHud')
  beacon = safeCall(() => l3.createBeacon?.(params.run, session), 'createBeacon')

  record({
    ...base(),
    type: 'session',
    ua: navigator.userAgent,
    dpr: window.devicePixelRatio,
    screen: `${screen.width}x${screen.height}`,
    params,
  })
  if (l3.missing.length) {
    record({ ...base(), type: 'note', text: `L3 off: ${l3.missing.join(', ')}` })
    setStatus(`L3 일부 꺼짐 — ${l3.missing.join(', ')}`)
  }

  wireEngineEvents()
  wireVideoEvents()
  wireOrientation()

  // quality=saved(기본)일 때만 저장값을 읽는다. ABR 실험 링크는 quality=auto를 명시한다.
  const start = initialQuality(params.quality, () => readStored(STORAGE_KEYS.quality))
  if (manualLevels && start.choice !== 'auto') {
    // 로드 전에 고르면 엔진이 첫 세그먼트부터 그 화질을 쓴다.
    engine.setLevel(start.choice, 'smooth')
    record({ ...base(), type: 'levelRequested', choice: start.choice, mode: 'smooth' })
    record({ ...base(), type: 'note', text: `initial quality ${start.choice} (${start.from})` })
  }

  const contentPromise = fetchSubtitleTracks(params.content)
  let loaded = true
  try {
    await engine.load(video, playbackSourceFor(params, session))
  } catch (err) {
    // 엔진이 error 이벤트를 이미 냈다. 화면에만 남긴다.
    loaded = false
    fatalError ??= `load 실패: ${err instanceof Error ? err.message : String(err)}`
    setStatus(fatalError)
  }
  renderQuality()

  setInterval(updateHud, 500)
  setInterval(() => frames.tick(), 10_000)
  updateHud()

  // load 실패나 hlsjs-mms 미지원이면 재생을 시작하지 않는다(거짓 autoplay blocked를 남기지 않게).
  if (!loaded || fatalError) {
    record({ ...base(), type: 'note', text: `playback not started: ${fatalError ?? 'load failed'}` })
    debug.ready = true
    runAutopilot(false)
    return
  }
  renderer = await attachSubtitles(l3, await contentPromise)
  debug.ready = true
  runAutopilot(true)
  wireFullscreenAndHolds()
  startPlayback()
}

// ── 전체화면·정지 지점(감독자, P3 추가 검증) ─────────────────────────────────
// 버튼(사용자 동작)으로 세 방식을 시험한다. 쿼리 fs=native|element|web이면 첫 playing 때 스크립트로도 시도해
// 사용자 동작 없이 되는지 남긴다. holds=10.5,12.5면 그 시각에 멈춰 화면을 찍을 틈을 준다.

function wireFullscreenAndHolds(): void {
  const fs = createFullscreen(
    video,
    ui.stage,
    (text, error) =>
      record({ ...base(), ...(error ? { type: 'error' as const, fatal: false, detail: text } : { type: 'note' as const, text }) }),
    (value) => {
      window.VideoLab?.postMessage(JSON.stringify({ type: 'orientation', value }))
      record({ ...base(), type: 'note', text: `orientation ${value}` })
    },
  )
  record({ ...base(), type: 'note', text: `fullscreen caps ${fullscreenCapabilities(video, ui.stage)}` })
  for (const button of ui.fullscreen.querySelectorAll<HTMLButtonElement>('button[data-fs]')) {
    button.addEventListener('click', () => {
      const mode = button.dataset.fs
      if (mode === 'exit') fs.exit()
      else fs.enter(mode as FullscreenMode)
    })
  }
  const fsQuery = parseFullscreenMode(query.get('fs'))
  const { holds, holdMs } = parseHolds(query)
  video.addEventListener(
    'playing',
    () => {
      if (fsQuery) fs.enter(fsQuery)
      if (holds.length) watchHolds(holds, holdMs)
    },
    { once: true },
  )
}

function watchHolds(holds: number[], holdMs: number): void {
  const queue = [...holds]
  let holding = false
  const label = `lang=${params.lang ?? 'off'} subs=${params.subs} fs=${query.get('fs') ?? '-'}`
  const check = () => {
    const next = queue[0]
    if (holding || next === undefined || video.currentTime < next) return
    queue.shift()
    holding = true
    video.pause()
    record({ ...base(), type: 'note', text: `hold start ${next} ${label}` })
    window.setTimeout(() => {
      record({ ...base(), type: 'note', text: `hold end ${next} ${label}` })
      holding = false
      if (!pilotFinished) void video.play().catch(() => undefined)
    }, holdMs)
  }
  video.addEventListener('timeupdate', check)
}

// ── 자동 진행(감독자, P3) ───────────────────────────────────────────────────
// actions·dur·next 쿼리(autopilot.ts). 첫 playing 뒤 일정대로 화질을 고르고, dur초 뒤 끝내고 next로 간다.
// 재생이 시작되지 않아도 dur+20초 뒤 next로 넘어가 자동 진행 연쇄가 멈추지 않게 한다.

const pilot = parseAutopilot(query, location.origin)
let pilotFinished = false

function runAutopilot(started: boolean): void {
  if (pilot.actions.length === 0 && pilot.dur === null) return
  record({
    ...base(),
    type: 'note',
    text: `autopilot actions=${formatActions(pilot.actions) || '-'} dur=${pilot.dur ?? '-'} next=${pilot.next ? 'yes' : 'no'}`,
  })
  const guard = window.setTimeout(() => finishAutopilot('timeout'), ((pilot.dur ?? 60) + 20) * 1000)
  if (!started) return
  video.addEventListener(
    'playing',
    () => {
      window.clearTimeout(guard)
      for (const action of pilot.actions) window.setTimeout(() => applyAutopilotAction(action), action.at * 1000)
      if (pilot.dur !== null) window.setTimeout(() => finishAutopilot('end'), pilot.dur * 1000)
    },
    { once: true },
  )
}

function applyAutopilotAction(action: AutopilotAction): void {
  if (!manualLevels || pilotFinished) return
  record({ ...base(), type: 'levelRequested', choice: action.choice, mode: action.mode })
  engine.setLevel(action.choice, action.mode)
  // UI 버튼(chooseQuality)과 같이 quality=saved로 연 화면에서만 저장한다(E7 자동 진행).
  if (params.quality === 'saved') save(STORAGE_KEYS.quality, String(action.choice))
  markQuality()
}

function finishAutopilot(reason: 'end' | 'timeout'): void {
  if (pilotFinished) return
  pilotFinished = true
  record({ ...base(), type: 'note', text: `autopilot ${reason}` })
  video.pause()
  const next = pilot.next
  // 비콘이 나갈 틈을 조금 두고 넘어간다. 떠날 때 pagehide가 droppedFrames 최종값을 보낸다.
  if (next) window.setTimeout(() => location.assign(next), 300)
}

// ── 이벤트 → BeaconEvent ────────────────────────────────────────────────────

function base(at?: number): BeaconBase {
  return {
    run: params.run,
    session,
    t: at === undefined ? Date.now() : epochMs(at),
    mediaTime: Math.round(video.currentTime * 1000) / 1000,
  }
}

function record(event: BeaconEvent): void {
  events.push(event)
  try {
    hud?.log(event)
  } catch (err) {
    console.error('[lab] hud.log', err)
  }
  try {
    beacon?.send(event)
  } catch (err) {
    console.error('[lab] beacon.send', err)
  }
}

function wireEngineEvents(): void {
  engine.on((event) => {
    if (event.type === 'levelSwitched') stats.engineHeight = event.height
    if (event.type === 'stall' && event.phase === 'start') stats.stallCount++
    if (event.type === 'stall' && event.phase === 'end') stats.stallMs += event.durationMs ?? 0
    if (event.type === 'error' && event.fatal) {
      fatalError = `오류: ${event.detail}`
      setStatus(fatalError)
    }
    record(engineEventToBeacon(event, base(event.at), engine.kind))
    if (event.type === 'levelSwitched') markQuality()
  })
}

function wireVideoEvents(): void {
  // 첫 프레임 기준은 video.play()를 부른 순간. 자동 재생이 막히면 사용자가 재생을 누른 순간(play 이벤트)이다.
  video.addEventListener('play', () => firstFrame.played())
  video.addEventListener('playing', () => {
    const ms = firstFrame.playing()
    if (ms !== null) record({ ...base(), type: 'firstFrame', ms })
  })
  // hls.js는 엔진이 말하는 화질과 화면의 videoHeight를 따로 남긴다(native·swap은 엔진 이벤트가 곧 videoHeight).
  if (levelReporter(engine.kind) === 'engine') {
    video.addEventListener('resize', () => {
      if (!video.videoHeight) return
      record({
        ...base(),
        type: 'levelSwitched',
        height: video.videoHeight,
        auto: engine.currentChoice() === 'auto',
        reportedBy: 'videoHeight',
      })
    })
  }
  // 끝날 때는 값이 같아도 최종값(total 포함)을 보낸다.
  video.addEventListener('ended', () => frames.final())
  window.addEventListener('pagehide', () => frames.final())
}

function startPlayback(): void {
  firstFrame.requested()
  video.play().catch((err: unknown) => {
    if (isAutoplayBlocked(err)) {
      firstFrame.blocked()
      record({ ...base(), type: 'note', text: 'autoplay blocked: NotAllowedError' })
      if (!fatalError) setStatus('자동 재생이 막혔다. 영상의 재생 버튼을 누른다.')
      return
    }
    // 그 밖의 거부(NotSupportedError, AbortError …)는 오류로 남기고 화면에도 그대로 보인다.
    const detail = playErrorDetail(err)
    record({ ...base(), type: 'error', fatal: false, detail })
    if (!fatalError) setStatus(`재생 실패: ${detail}`)
  })
}

// ── 화질 ────────────────────────────────────────────────────────────────────

function renderQuality(): void {
  const levels = [...engine.levels()].sort((a, b) => b.height - a.height)
  ui.quality.hidden = levels.length === 0
  ui.modeRow.hidden = !(engine.kind === 'hlsjs' || engine.kind === 'hlsjs-mms')
  const choices: { choice: LevelChoice; label: string }[] = [
    { choice: 'auto', label: '자동' },
    ...levels.map((level) => ({
      choice: level.height,
      label: `${level.height}p${level.bitrate ? ` · ${(level.bitrate / 1e6).toFixed(1)}M` : ''}`,
    })),
  ]
  ui.qualityButtons.replaceChildren(
    ...choices.map(({ choice, label }) => {
      const button = el('button', { type: 'button', 'data-quality': String(choice) }, label)
      button.addEventListener('click', () => chooseQuality(choice))
      return button
    }),
  )
  markQuality()
}

function markQuality(): void {
  const current = String(engine.currentChoice())
  for (const button of ui.qualityButtons.querySelectorAll<HTMLButtonElement>('button[data-quality]')) {
    button.setAttribute('aria-pressed', String(button.dataset.quality === current))
  }
}

function selectedMode(): Mode {
  const checked = ui.modeRow.querySelector<HTMLInputElement>('input[name="mode"]:checked')
  return checked?.value === 'immediate' ? 'immediate' : 'smooth'
}

function chooseQuality(choice: LevelChoice): void {
  const mode = selectedMode()
  record({ ...base(), type: 'levelRequested', choice, mode })
  engine.setLevel(choice, mode)
  // quality=saved로 연 화면에서만 저장한다. 다른 실험의 선택이 E7 저장값을 바꾸지 않게.
  if (params.quality === 'saved') save(STORAGE_KEYS.quality, String(choice))
  markQuality()
}

function save(key: string, value: string): void {
  if (writeStored(key, value)) record({ ...base(), type: 'saved', key, value })
  else record({ ...base(), type: 'note', text: `localStorage write failed: ${key}` })
}

// ── 자막 ────────────────────────────────────────────────────────────────────

async function fetchSubtitleTracks(content: string): Promise<SubtitleTrackSource[]> {
  try {
    const res = await fetch(`/api/contents/${encodeURIComponent(content)}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const body = (await res.json()) as { content?: { subtitles?: SubtitleTrackSource[] } }
    const tracks = body.content?.subtitles
    return Array.isArray(tracks) ? tracks : []
  } catch (err) {
    record({ ...base(), type: 'error', fatal: false, detail: `content api: ${err instanceof Error ? err.message : String(err)}` })
    return []
  }
}

function initialLanguage(): ServiceLanguage | null {
  if (hasExplicitLanguage(query)) return params.lang
  const stored = parseStoredLanguage(readStored(STORAGE_KEYS.subtitleLang))
  return stored === undefined ? params.lang : stored
}

async function attachSubtitles(l3: L3Modules, tracks: SubtitleTrackSource[]): Promise<SubtitleRenderer | null> {
  ui.subs.hidden = true
  if (params.subs === 'none' || !l3.createRenderer || tracks.length === 0) return null
  const created = safeCall(() => l3.createRenderer?.(params.subs), 'createRenderer')
  if (!created) return null
  created.on((cue) => record(cueEventToBeacon(cue, base(cue.at), params.subs)))
  try {
    await created.attach(video, ui.overlay, tracks, engine)
  } catch (err) {
    record({ ...base(), type: 'error', fatal: false, detail: `subs attach: ${err instanceof Error ? err.message : String(err)}` })
    return null
  }
  const language = initialLanguage()
  created.select(language)
  renderLanguages(created, tracks, language)
  return created
}

function renderLanguages(target: SubtitleRenderer, tracks: SubtitleTrackSource[], language: ServiceLanguage | null): void {
  const options = [
    el('option', { value: 'off' }, '끔'),
    ...tracks.map((track) =>
      el('option', { value: track.language }, `${track.language}${track.source === 'AI' ? ' (AI)' : ''}`),
    ),
  ]
  ui.langSelect.replaceChildren(...options)
  ui.langSelect.value = language ?? 'off'
  ui.langSelect.onchange = () => {
    const value = ui.langSelect.value
    target.select(value === 'off' ? null : (value as ServiceLanguage))
    save(STORAGE_KEYS.subtitleLang, value)
  }
  ui.subs.hidden = false
}

// ── 가로 모드 (앱 셸 JS 채널) ────────────────────────────────────────────────

function wireOrientation(): void {
  const channel = window.VideoLab
  ui.orientation.hidden = !channel
  if (!channel) return
  for (const button of ui.orientation.querySelectorAll<HTMLButtonElement>('button[data-orientation]')) {
    button.addEventListener('click', () => {
      const value = button.dataset.orientation as Orientation
      channel.postMessage(JSON.stringify({ type: 'orientation', value }))
      record({ ...base(), type: 'note', text: `orientation ${value}` })
    })
  }
}

// ── HUD ─────────────────────────────────────────────────────────────────────

function bufferAhead(): number {
  const time = video.currentTime
  for (let i = 0; i < video.buffered.length; i++) {
    if (video.buffered.start(i) <= time + 0.1 && time <= video.buffered.end(i)) return video.buffered.end(i) - time
  }
  return 0
}

function updateHud(): void {
  if (!hud) return
  const hls = engine.hlsInstance?.() as { bandwidthEstimate?: number } | undefined
  const quality = video.getVideoPlaybackQuality?.()
  const rows: [string, string][] = [
    ['run', params.run],
    ['engine', `${engine.kind}${cap ? ' (cap)' : ''} · subs=${params.subs}`],
    ['choice', `${engine.currentChoice()} (quality=${params.quality})`],
    ['level', stats.engineHeight ? `${stats.engineHeight}p` : '-'],
    ['video', `${video.videoWidth}x${video.videoHeight}`],
    ['buffer', `${bufferAhead().toFixed(1)}s`],
    ['bandwidth', hls?.bandwidthEstimate ? `${(hls.bandwidthEstimate / 1e6).toFixed(2)} Mbps` : '-'],
    ['stalls', `${stats.stallCount} · ${Math.round(stats.stallMs)}ms`],
    ['dropped', quality ? `${quality.droppedVideoFrames}/${quality.totalVideoFrames}` : '-'],
    ['time', video.currentTime.toFixed(2)],
  ]
  for (const [key, value] of rows) {
    try {
      hud.setRow(key, value)
    } catch (err) {
      console.error('[lab] hud.setRow', err)
      return
    }
  }
}

// ── DOM ─────────────────────────────────────────────────────────────────────

function buildUi() {
  const app = document.querySelector<HTMLElement>('#app') ?? document.body
  const videoEl = el('video', { controls: '', playsinline: '', 'webkit-playsinline': '', preload: 'auto' })
  videoEl.muted = true
  videoEl.playsInline = true
  const overlay = el('div', { class: 'subs-overlay', 'data-role': 'subs-overlay' })
  const hudBox = el('div', { class: 'hud', 'data-role': 'hud' })
  const stage = el('div', { class: 'stage' }, videoEl, overlay, hudBox)

  const status = el('p', { class: 'status', 'data-role': 'status' })
  const qualityButtons = el('div', { class: 'buttons', 'data-role': 'quality-buttons' })
  const modeRow = el(
    'div',
    { class: 'mode', 'data-role': 'mode' },
    radio('smooth', 'smooth (nextLevel)', true),
    radio('immediate', 'immediate (currentLevel)', false),
  )
  const quality = el('section', { 'data-role': 'quality' }, el('h2', {}, '화질'), qualityButtons, modeRow)
  const langSelect = el('select', { 'data-role': 'lang' })
  const subs = el('section', { 'data-role': 'subs' }, el('h2', {}, '자막'), langSelect)
  const orientation = el(
    'section',
    { 'data-role': 'orientation' },
    el('h2', {}, '가로 모드'),
    el(
      'div',
      { class: 'buttons' },
      ...(['landscape', 'portrait', 'auto'] as const).map((value) =>
        el('button', { type: 'button', 'data-orientation': value }, value),
      ),
    ),
  )
  const fullscreen = el(
    'section',
    { 'data-role': 'fullscreen' },
    el('h2', {}, '전체화면'),
    el(
      'div',
      { class: 'buttons' },
      el('button', { type: 'button', 'data-fs': 'native' }, '기본'),
      el('button', { type: 'button', 'data-fs': 'element' }, '요소'),
      el('button', { type: 'button', 'data-fs': 'web' }, '웹'),
      el('button', { type: 'button', 'data-fs': 'exit' }, '나가기'),
    ),
  )
  const meta = el(
    'p',
    { class: 'meta' },
    `run=${params.run} · engine=${params.engine}${cap ? ' cap' : ''} · ladder-${params.ladder}/${params.segments} · profile=${params.profile} · quality=${params.quality} · `,
    el('a', { href: './' }, '실행 순서표'),
  )
  quality.hidden = true
  subs.hidden = true
  orientation.hidden = true
  // 전체화면 버튼을 패널 맨 위에 둔다(adb 탭 좌표가 화질 버튼 수에 따라 흔들리지 않게)
  app.replaceChildren(stage, status, el('div', { class: 'panel' }, fullscreen, quality, subs, orientation), meta)
  return { video: videoEl, stage, overlay, hud: hudBox, status, quality, qualityButtons, modeRow, subs, langSelect, orientation, fullscreen }
}

function radio(value: Mode, label: string, checked: boolean): HTMLLabelElement {
  const input = el('input', { type: 'radio', name: 'mode', value })
  input.checked = checked
  return el('label', {}, input, ` ${label}`)
}

function setStatus(text: string): void {
  ui.status.textContent = text
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value)
  node.append(...children)
  return node
}

function safeCall<T>(fn: () => T, label: string): T | undefined {
  try {
    return fn()
  } catch (err) {
    console.error(`[lab] ${label}`, err)
    return undefined
  }
}

/** crypto.randomUUID는 보안 컨텍스트에서만 된다. 기기에서는 http://<맥 IP>:8080 이라 getRandomValues로 만든다 */
function newSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
