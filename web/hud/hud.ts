// L3 subs-hud. 화면 위 측정 HUD. 고정 위치의 반투명 패널이다.
// 녹화를 가리지 않게 기본은 오른쪽 위 한 줄(왼쪽 위 화질 색 상자와 오른쪽 가운데 초 표시를 비켜 간다).
// 한 줄을 누르면 모든 행과 최근 이벤트가 펼쳐진다.
import type { BeaconEvent, HudSink } from '../shared/contract'

/** 행 키와 이름. 순서대로 그린다. 여기에 없는 키로 setRow하면 끝에 붙는다 */
export const HUD_ROWS = [
  ['engine', '엔진'],
  ['choice', '고른 화질'],
  ['level', '엔진 화질'],
  ['height', '실제 videoHeight'],
  ['buffer', '버퍼(앞으로)'],
  ['bandwidth', '대역폭 추정'],
  ['stalls', '끊김(횟수·총시간)'],
  ['dropped', '떨어진 프레임'],
  ['subs', '자막 어긋남'],
] as const

export type HudRowKey = (typeof HUD_ROWS)[number][0]

/** 접혔을 때 한 줄에 넣는 행과 짧게 줄이는 법. 폰 폭에서도 앞쪽(화질·자막 어긋남·끊김)은 보이게 이 순서로 둔다 */
const SUMMARY: ReadonlyArray<[key: string, compact: (value: string) => string]> = [
  ['engine', (v) => head(v)],
  ['choice', (v) => head(v)],
  ['height', (v) => head(v)],
  ['subs', (v) => `자막 ${v.replace(/ \(끝\)$/, '')}`],
  ['stalls', (v) => `끊김 ${v.replace(/ · /, '·').replace(' (끊김 중)', '!')}`],
  ['buffer', (v) => `buf ${head(v)}`],
  ['dropped', (v) => `drop ${v}`],
]
const SUMMARY_KEYS: readonly string[] = SUMMARY.map(([key]) => key)

/** 'native · subs=custom' → 'native', '720p (1280×720)' → '720p', '8.1s @ 3.9s' → '8.1s' */
function head(value: string): string {
  return value.split(/ [·(@]/)[0]!.trim()
}
const EMPTY = '–'
const LOG_SIZE = 8

export interface Hud extends HudSink {
  readonly element: HTMLElement
  readonly expanded: boolean
  getRow(key: string): string | undefined
  toggle(expanded?: boolean): void
  destroy(): void
}

export function createHud(container: HTMLElement, options: { expanded?: boolean } = {}): Hud {
  const doc = container.ownerDocument
  const rows = new Map<string, string>(HUD_ROWS.map(([key]) => [key, EMPTY]))
  const labels = new Map<string, string>(HUD_ROWS)
  const logLines: string[] = []
  const started = performance.now()
  let expanded = options.expanded ?? false
  let stallCount = 0
  let stallTotalMs = 0
  let stalling = false
  let currentCue: string | null = null
  let currentCueText = EMPTY

  const root = doc.createElement('div')
  root.className = 'lab-hud'
  root.dataset.labHud = ''
  Object.assign(root.style, {
    position: 'fixed',
    top: 'env(safe-area-inset-top, 0px)',
    right: 'env(safe-area-inset-right, 0px)',
    zIndex: '2147483000',
    maxWidth: 'min(78vw, 560px)',
    font: '11px/1.35 ui-monospace, SFMono-Regular, Menlo, monospace',
    color: '#fff',
    background: 'rgba(0, 0, 0, 0.55)',
    borderBottomLeftRadius: '6px',
    webkitTextSizeAdjust: '100%',
  } satisfies Partial<CSSStyleDeclaration>)

  const bar = doc.createElement('button')
  bar.type = 'button'
  bar.className = 'lab-hud-bar'
  Object.assign(bar.style, {
    display: 'block',
    width: '100%',
    margin: '0',
    padding: '2px 8px',
    border: '0',
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    textAlign: 'left',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    cursor: 'pointer',
  } satisfies Partial<CSSStyleDeclaration>)

  const panel = doc.createElement('div')
  panel.className = 'lab-hud-panel'
  Object.assign(panel.style, { padding: '2px 8px 6px', maxHeight: '60vh', overflowY: 'auto' })

  const table = doc.createElement('dl')
  Object.assign(table.style, {
    display: 'grid',
    gridTemplateColumns: 'auto 1fr',
    columnGap: '10px',
    margin: '0',
  } satisfies Partial<CSSStyleDeclaration>)
  const log = doc.createElement('ol')
  log.className = 'lab-hud-log'
  Object.assign(log.style, { margin: '4px 0 0', padding: '0', listStyle: 'none', opacity: '0.85' })
  panel.append(table, log)
  root.append(bar, panel)
  container.append(root)

  const rowEls = new Map<string, HTMLElement>()
  const ensureRowEl = (key: string): HTMLElement => {
    let dd = rowEls.get(key)
    if (dd) return dd
    const dt = doc.createElement('dt')
    dt.textContent = labels.get(key) ?? key
    Object.assign(dt.style, { margin: '0', opacity: '0.75' })
    dd = doc.createElement('dd')
    dd.dataset.hudRow = key
    dd.textContent = rows.get(key) ?? EMPTY
    Object.assign(dd.style, { margin: '0', whiteSpace: 'pre-wrap', wordBreak: 'break-all' })
    table.append(dt, dd)
    rowEls.set(key, dd)
    return dd
  }
  for (const [key] of HUD_ROWS) ensureRowEl(key)

  const renderSummary = () => {
    const parts = SUMMARY.flatMap(([key, compact]) => {
      const value = rows.get(key)
      return value && value !== EMPTY ? [compact(value)] : []
    })
    bar.textContent = `${expanded ? '▾' : '▸'} ${parts.length ? parts.join(' | ') : 'HUD'}`
  }

  const renderExpanded = () => {
    panel.style.display = expanded ? 'block' : 'none'
    bar.setAttribute('aria-expanded', String(expanded))
    root.dataset.expanded = String(expanded)
  }

  const setRow = (key: string, value: string) => {
    rows.set(key, value)
    ensureRowEl(key).textContent = value
    if (SUMMARY_KEYS.includes(key)) renderSummary()
  }

  const pushLog = (line: string) => {
    logLines.unshift(line)
    logLines.length = Math.min(logLines.length, LOG_SIZE)
    log.replaceChildren(
      ...logLines.map((text) => {
        const li = doc.createElement('li')
        li.textContent = text
        return li
      }),
    )
  }

  const stallText = () =>
    `${stallCount}회 · ${(stallTotalMs / 1000).toFixed(1)}s${stalling ? ' (끊김 중)' : ''}`

  const hud: Hud = {
    element: root,
    get expanded() {
      return expanded
    },
    getRow: (key) => rows.get(key),
    setRow,
    log(event: BeaconEvent) {
      const derived = describe(event)
      switch (event.type) {
        case 'session':
          setRow('engine', `${event.params.engine} · subs=${event.params.subs}`)
          setRow('run', event.run)
          break
        case 'firstFrame':
          setRow('firstFrame', `${Math.round(event.ms)}ms`)
          break
        case 'stall':
          if (event.phase === 'start') {
            stallCount += 1
            stalling = true
          } else {
            stalling = false
            stallTotalMs += event.durationMs ?? 0
          }
          setRow('stalls', stallText())
          break
        case 'levelRequested':
          setRow('choice', `${event.choice === 'auto' ? 'auto' : `${event.choice}p`} (${event.mode})`)
          break
        case 'levelSwitched':
          if (event.reportedBy === 'engine') setRow('level', `${event.height}p${event.auto ? ' (auto)' : ''}`)
          else setRow('height', `${event.height}p`)
          break
        case 'cue':
          if (event.phase === 'shown') {
            currentCue = event.cueId
            currentCueText = `${event.cueId} ${signed(event.offsetMs)}ms`
            setRow('subs', currentCueText)
          } else if (event.cueId === currentCue) {
            currentCue = null
            setRow('subs', `${currentCueText} (끝)`)
          }
          break
        case 'droppedFrames':
          setRow('dropped', `${event.dropped}/${event.total}`)
          break
        case 'error':
          setRow('error', `${event.fatal ? 'FATAL ' : ''}${event.detail}`)
          break
        default:
          break
      }
      pushLog(`+${((performance.now() - started) / 1000).toFixed(1)}s ${derived}`)
    },
    toggle(next) {
      expanded = next ?? !expanded
      renderExpanded()
      renderSummary()
    },
    destroy() {
      bar.removeEventListener('click', onClick)
      root.remove()
    },
  }

  const onClick = () => hud.toggle()
  bar.addEventListener('click', onClick)
  renderExpanded()
  renderSummary()
  return hud
}

function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n)
}

/** 로그 한 줄 */
export function describe(event: BeaconEvent): string {
  switch (event.type) {
    case 'session':
      return `session ${event.params.engine}/${event.params.subs} dpr=${event.dpr} ${event.screen}`
    case 'firstFrame':
      return `firstFrame ${Math.round(event.ms)}ms`
    case 'stall':
      return `stall ${event.phase}${event.durationMs != null ? ` ${Math.round(event.durationMs)}ms` : ''}`
    case 'levelRequested':
      return `levelRequested ${event.choice} ${event.mode}`
    case 'levelSwitched':
      return `levelSwitched ${event.height}p${event.auto ? ' auto' : ''} (${event.reportedBy})`
    case 'cue':
      return `cue ${event.phase} ${event.cueId} ${signed(event.offsetMs)}ms [${event.renderer}]`
    case 'droppedFrames':
      return `dropped ${event.dropped}/${event.total}`
    case 'saved':
      return `saved ${event.key}=${event.value}`
    case 'error':
      return `error${event.fatal ? ' FATAL' : ''} ${event.detail}`
    case 'note':
      return `note ${event.text}`
  }
}
