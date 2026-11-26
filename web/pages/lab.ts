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
import { cueEventToBeacon, engineEventToBeacon, epochMs, levelReporter } from './beacon.ts'
import { type L3Modules, loadL3 } from './l3.ts'
import { hasExplicitLanguage, parseLabParams, playbackSourceFor } from './params.ts'
import { parseQuality, parseStoredLanguage, readStored, writeStored } from './storage.ts'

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
const cap = query.get('cap') === '1'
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

const stats = { engineHeight: 0, stallCount: 0, stallMs: 0, lastDropped: -1 }
let loadStartedAt = 0
let firstFrameSent = false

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

  const savedQuality = parseQuality(readStored(STORAGE_KEYS.quality))
  if (manualLevels && savedQuality !== null && savedQuality !== 'auto') {
    // 로드 전에 고르면 엔진이 첫 세그먼트부터 그 화질을 쓴다.
    engine.setLevel(savedQuality, 'smooth')
    record({ ...base(), type: 'levelRequested', choice: savedQuality, mode: 'smooth' })
    record({ ...base(), type: 'note', text: `restored quality ${savedQuality}` })
  }

  const contentPromise = fetchSubtitleTracks(params.content)
  loadStartedAt = performance.now()
  try {
    await engine.load(video, playbackSourceFor(params))
  } catch (err) {
    // 엔진이 error 이벤트를 이미 냈다. 화면에만 남긴다.
    setStatus(`load 실패: ${err instanceof Error ? err.message : String(err)}`)
  }
  renderQuality()

  renderer = await attachSubtitles(l3, await contentPromise)

  setInterval(updateHud, 500)
  setInterval(sendDroppedFrames, 10_000)
  updateHud()
  debug.ready = true
  startPlayback()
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
    if (event.type === 'error' && event.fatal) setStatus(`오류: ${event.detail}`)
    record(engineEventToBeacon(event, base(event.at), engine.kind))
    if (event.type === 'levelSwitched') markQuality()
  })
}

function wireVideoEvents(): void {
  video.addEventListener('playing', () => {
    if (firstFrameSent) return
    firstFrameSent = true
    record({ ...base(), type: 'firstFrame', ms: Math.round(performance.now() - loadStartedAt) })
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
  video.addEventListener('ended', sendDroppedFrames)
  window.addEventListener('pagehide', sendDroppedFrames)
}

function sendDroppedFrames(): void {
  const quality = video.getVideoPlaybackQuality?.()
  if (!quality || quality.droppedVideoFrames === stats.lastDropped) return
  stats.lastDropped = quality.droppedVideoFrames
  record({ ...base(), type: 'droppedFrames', dropped: quality.droppedVideoFrames, total: quality.totalVideoFrames })
}

function startPlayback(): void {
  video.play().catch((err: unknown) => {
    const name = err instanceof Error ? err.name : String(err)
    record({ ...base(), type: 'note', text: `autoplay blocked: ${name}` })
    setStatus('자동 재생이 막혔다. 영상의 재생 버튼을 누른다.')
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
  save(STORAGE_KEYS.quality, String(choice))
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
    ['choice', String(engine.currentChoice())],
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
  const meta = el(
    'p',
    { class: 'meta' },
    `run=${params.run} · engine=${params.engine} · ladder-${params.ladder}/${params.segments} · profile=${params.profile} · `,
    el('a', { href: './' }, '실행 순서표'),
  )
  quality.hidden = true
  subs.hidden = true
  orientation.hidden = true
  app.replaceChildren(stage, status, el('div', { class: 'panel' }, quality, subs, orientation), meta)
  return { video: videoEl, overlay, hud: hudBox, status, quality, qualityButtons, modeRow, subs, langSelect, orientation }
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
