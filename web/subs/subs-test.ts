// L3 subs-hud. L2(/lab) 없이 자막 방식들과 HUD·비콘을 혼자 확인하는 시험 페이지.
// 쿼리: subs=native|custom|hls|frame|none (custom)  lang=KO|EN|…|off (KO)
//       engine=native|hlsjs (기본: 브라우저가 HLS를 바로 재생하면 native, 아니면 hlsjs)
//       master=<재생목록 경로> (/media/pattern/ladder-4/fmp4/master.m3u8, subs=hls면 master-subs.m3u8)
//       content=demo  run=subs-test  autoplay=1
// 재생은 최소한만 한다: native는 video.src, hlsjs는 hls.js 기본 설정.
import type {
  BeaconEvent,
  CueEvent,
  EngineEvent,
  EngineKind,
  LabParams,
  PlaybackEngine,
  PlaybackSource,
  ServiceLanguage,
  SubsKind,
  SubtitleRenderer,
  SubtitleTrackSource,
} from '../shared/contract'
import { createBeacon, createHud, createSessionId, watchDroppedFrames, watchVideo } from '../hud/index'
import type { BeaconBody } from '../hud/index'
import { LANG_LABEL, cueBeaconBody, createRenderer, masterFor, toServiceLanguage } from './index'

declare global {
  interface Window {
    /** e2e가 읽는 자리 */
    __subsTest?: {
      video: HTMLVideoElement
      overlay: HTMLElement
      renderer: SubtitleRenderer | null
      engine: PlaybackEngine
      cueEvents: CueEvent[]
      beacons: BeaconEvent[]
      ready: boolean
    }
  }
}

const SUBS_KINDS: readonly SubsKind[] = ['none', 'native', 'custom', 'hls', 'frame']
const DEFAULT_MASTER = '/media/pattern/ladder-4/fmp4/master.m3u8'

const query = new URLSearchParams(location.search)
const subsKind: SubsKind = SUBS_KINDS.includes(query.get('subs') as SubsKind)
  ? (query.get('subs') as SubsKind)
  : 'custom'
const langParam = query.get('lang') ?? 'KO'
const initialLang: ServiceLanguage | null = langParam === 'off' ? null : (toServiceLanguage(langParam) ?? 'KO')
const run = query.get('run') ?? 'subs-test'
const content = query.get('content') ?? 'demo'
const master = query.get('master') ?? masterFor(subsKind, DEFAULT_MASTER)
const autoplay = query.get('autoplay') !== '0'

function canPlayHlsNatively(video: HTMLVideoElement): boolean {
  return video.canPlayType('application/vnd.apple.mpegurl') !== ''
}

// ── 최소 재생 엔진 ──────────────────────────────────────────────────────────

function createMiniEngine(kind: 'native' | 'hlsjs', session: string): PlaybackEngine {
  const listeners = new Set<(event: EngineEvent) => void>()
  const emit = (event: EngineEvent) => listeners.forEach((l) => l(event))
  let hls: import('hls.js').default | null = null
  let video: HTMLVideoElement | null = null
  let stallStart: number | null = null
  let played = false // 첫 재생 전 waiting은 끊김이 아니라 시작 지연(firstFrame)이다
  const onWaiting = () => {
    // 탐색 중 waiting은 끊김이 아니다
    if (!played || stallStart != null || video?.seeking) return
    stallStart = performance.now()
    emit({ type: 'stall', phase: 'start', at: stallStart })
  }
  /** 끊김을 닫는다. 재생이 이어지거나, 끊김 중에 탐색·일시정지·끝·오류·소스 교체가 오면 그 시각까지만 센다 */
  const endStall = () => {
    if (stallStart == null) return
    const at = performance.now()
    emit({ type: 'stall', phase: 'end', at, durationMs: at - stallStart })
    stallStart = null
  }
  const onPlaying = () => {
    played = true
    endStall()
  }
  const onError = () => {
    endStall()
    emit({ type: 'error', fatal: true, detail: `video error ${video?.error?.code ?? '?'} ${video?.error?.message ?? ''}`, at: performance.now() })
  }
  const closers = ['seeking', 'pause', 'ended', 'emptied'] as const

  return {
    kind,
    async load(el: HTMLVideoElement, source: PlaybackSource) {
      video = el
      el.addEventListener('waiting', onWaiting)
      el.addEventListener('playing', onPlaying)
      el.addEventListener('error', onError)
      for (const name of closers) el.addEventListener(name, endStall)
      if (kind === 'native') {
        el.src = source.master
        return
      }
      const { default: Hls } = await import('hls.js')
      if (!Hls.isSupported()) {
        emit({ type: 'error', fatal: true, detail: 'hls.js not supported (no MSE)', at: performance.now() })
        return
      }
      hls = new Hls({ cmcd: { sessionId: session, contentId: 'subs-test' } })
      hls.on(Hls.Events.ERROR, (_e, data) =>
        emit({ type: 'error', fatal: data.fatal, detail: `${data.type}/${data.details}`, at: performance.now() }),
      )
      hls.attachMedia(el)
      hls.loadSource(source.master)
    },
    levels: () => [],
    currentChoice: () => 'auto',
    setLevel: () => undefined,
    on(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    hlsInstance: () => hls ?? undefined,
    destroy() {
      hls?.destroy()
      video?.removeEventListener('waiting', onWaiting)
      video?.removeEventListener('playing', onPlaying)
      video?.removeEventListener('error', onError)
      for (const name of closers) video?.removeEventListener(name, endStall)
      listeners.clear()
    },
  }
}

// ── 자막 목록 ───────────────────────────────────────────────────────────────

async function loadSubtitleSources(): Promise<SubtitleTrackSource[]> {
  try {
    const res = await fetch(`/api/contents/${encodeURIComponent(content)}`)
    if (!res.ok) throw new Error(String(res.status))
    const body = (await res.json()) as { content?: { subtitles?: SubtitleTrackSource[] } }
    const list = body.content?.subtitles
    if (Array.isArray(list) && list.length) return list
  } catch (err) {
    console.warn('[subs-test] /api/contents 실패, 씨앗 자막으로 대신한다', err)
  }
  return [
    { language: 'KO', url: '/media/subtitles/ko.vtt', source: 'UPLOADED' },
    { language: 'EN', url: '/media/subtitles/en.vtt', source: 'UPLOADED' },
  ]
}

// ── 화면 ────────────────────────────────────────────────────────────────────

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  style: Partial<CSSStyleDeclaration> = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  Object.assign(node, props)
  Object.assign(node.style, style)
  return node
}

function linkFor(changes: Record<string, string>): string {
  const next = new URLSearchParams(location.search)
  for (const [k, v] of Object.entries(changes)) next.set(k, v)
  return `?${next.toString()}`
}

async function main() {
  const app = document.querySelector<HTMLElement>('#app')!
  const video = el('video', { playsInline: true, muted: true, controls: true, preload: 'auto' }, {
    width: '100%',
    height: '100%',
    display: 'block',
    background: '#000',
  })
  video.setAttribute('playsinline', '')
  video.setAttribute('webkit-playsinline', '')
  video.crossOrigin = 'anonymous'
  const overlay = el('div', { className: 'lab-overlay' }, { position: 'absolute', inset: '0', pointerEvents: 'none' })
  const stage = el('div', { className: 'lab-stage' }, {
    position: 'relative',
    width: '100%',
    maxWidth: '960px',
    aspectRatio: '16 / 9',
    margin: '0 auto',
    background: '#000',
  })
  stage.append(video, overlay)

  const engineKind: 'native' | 'hlsjs' =
    query.get('engine') === 'hlsjs' || query.get('engine') === 'native'
      ? (query.get('engine') as 'native' | 'hlsjs')
      : canPlayHlsNatively(video)
        ? 'native'
        : 'hlsjs'

  const session = createSessionId()
  const beacon = createBeacon(run, session)
  const hud = createHud(document.body)
  const cueEvents: CueEvent[] = []
  const beacons: BeaconEvent[] = []
  const report = (body: BeaconBody) => {
    const event = beacon.emit(body)
    beacons.push(event)
    hud.log(event)
    return event
  }

  const engine = createMiniEngine(engineKind, session)
  const renderer = createRenderer(subsKind)
  const sources = await loadSubtitleSources()

  // 컨트롤
  const controls = el('div', { className: 'lab-controls' }, {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px 14px',
    alignItems: 'center',
    maxWidth: '960px',
    margin: '10px auto',
    padding: '0 12px',
  })
  const kindLinks = el('span')
  kindLinks.append('subs: ')
  for (const kind of SUBS_KINDS) {
    const a = el('a', { href: linkFor({ subs: kind }), textContent: kind }, { marginRight: '6px' })
    if (kind === subsKind) a.style.fontWeight = '700'
    kindLinks.append(a)
  }
  const langSelect = el('select', { name: 'lang' })
  langSelect.append(el('option', { value: 'off', textContent: '끔' }))
  for (const s of sources) {
    langSelect.append(el('option', { value: s.language, textContent: `${LANG_LABEL[s.language]} (${s.language})` }))
  }
  langSelect.value = initialLang ?? 'off'
  langSelect.addEventListener('change', () => {
    const lang = langSelect.value === 'off' ? null : (langSelect.value as ServiceLanguage)
    renderer?.select(lang)
    report({ type: 'note', text: `lang=${lang ?? 'off'}` })
  })
  const restart = el('button', { type: 'button', textContent: '처음부터' })
  restart.addEventListener('click', () => {
    video.currentTime = 0
    void video.play()
  })
  const engineLinks = el('span')
  engineLinks.append(`engine: `)
  for (const kind of ['native', 'hlsjs'] as const) {
    const a = el('a', { href: linkFor({ engine: kind }), textContent: kind }, { marginRight: '6px' })
    if (kind === engineKind) a.style.fontWeight = '700'
    engineLinks.append(a)
  }
  const langLabel = el('label', { textContent: '자막 ' })
  langLabel.append(langSelect)
  controls.append(kindLinks, engineLinks, langLabel, restart)

  const cueLog = el('pre', { className: 'lab-cue-log' }, {
    maxWidth: '960px',
    margin: '0 auto',
    padding: '0 12px',
    font: '12px/1.4 ui-monospace, Menlo, monospace',
    whiteSpace: 'pre-wrap',
    opacity: '0.85',
  })
  const title = el('h1', { textContent: `subs-test · subs=${subsKind} · engine=${engineKind}` }, {
    font: '600 14px system-ui',
    margin: '28px 12px 8px',
    maxWidth: '960px',
  })
  app.append(title, stage, controls, cueLog)

  // 측정 연결
  const params: LabParams = {
    engine: engineKind as EngineKind,
    src: 'pattern',
    ladder: '4',
    segments: 'fmp4',
    subs: subsKind,
    lang: initialLang,
    profile: 'none',
    content,
    run,
  }
  report({
    type: 'session',
    ua: navigator.userAgent,
    dpr: window.devicePixelRatio,
    screen: `${screen.width}x${screen.height}`,
    params,
  })
  hud.setRow('engine', `${engineKind} · subs=${subsKind}`)
  hud.setRow('choice', 'auto')

  engine.on((event) => {
    if (event.type === 'stall') report({ type: 'stall', phase: event.phase, durationMs: event.durationMs, mediaTime: video.currentTime })
    else if (event.type === 'error') report({ type: 'error', fatal: event.fatal, detail: event.detail, mediaTime: video.currentTime })
  })

  renderer?.on((event) => {
    cueEvents.push(event)
    const body = cueBeaconBody(event, subsKind)
    report(body)
    cueLog.textContent = `${body.phase.padEnd(6)} ${body.cueId} 예정 ${body.scheduledStart.toFixed(3)}s 실제 ${event.mediaTime.toFixed(3)}s 어긋남 ${body.offsetMs}ms\n${cueLog.textContent ?? ''}`.slice(0, 4000)
  })

  let lastHeight = 0
  video.addEventListener('resize', () => {
    if (!video.videoHeight || video.videoHeight === lastHeight) return
    lastHeight = video.videoHeight
    report({ type: 'levelSwitched', height: video.videoHeight, auto: true, reportedBy: 'videoHeight', mediaTime: video.currentTime })
  })
  watchVideo(hud, video, { engine })
  watchDroppedFrames(video, (body) => report(body))

  // firstFrame: 실제 재생 요청(play() 호출, 자동 재생이 막혔으면 사용자가 누른 때)부터 첫 playing까지
  let playRequestedAt: number | null = null
  let firstFrameSent = false
  video.addEventListener('play', () => {
    if (!firstFrameSent && playRequestedAt == null) playRequestedAt = performance.now()
  })
  video.addEventListener('playing', () => {
    if (firstFrameSent || playRequestedAt == null) return
    firstFrameSent = true
    report({ type: 'firstFrame', ms: Math.round(performance.now() - playRequestedAt), mediaTime: video.currentTime })
  })

  window.__subsTest = { video, overlay, renderer, engine, cueEvents, beacons, ready: false }

  // 렌더러는 재생 전에 붙인다. hls 방식도 hls.js 인스턴스가 load() 안에서 생기는 것을 스스로 따라간다
  if (renderer) {
    await renderer.attach(video, overlay, sources, engine)
    renderer.select(initialLang)
  }
  await engine.load(video, { master })
  window.__subsTest.ready = true

  if (autoplay) {
    playRequestedAt = performance.now()
    video.play().catch((err: unknown) => {
      if (!firstFrameSent) playRequestedAt = null // 사용자가 누를 때부터 다시 잰다
      report({ type: 'note', text: `autoplay blocked: ${String(err)}` })
    })
  }
}

void main().catch((err: unknown) => {
  console.error(err)
  document.querySelector('#app')!.textContent = `subs-test 오류: ${String(err)}`
})
