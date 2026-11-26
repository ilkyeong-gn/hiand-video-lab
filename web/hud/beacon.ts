// L3 subs-hud. 측정 이벤트를 /beacon 으로 보낸다(CONTRACT.md 4절). 본문은 JSON 한 줄.
import type { BeaconEvent, BeaconSender } from '../shared/contract'

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** run·session·t를 뺀 비콘 본문. createBeacon(run, session).emit(body)가 나머지를 채운다 */
export type BeaconBody = DistributiveOmit<BeaconEvent, 'run' | 'session' | 't'>

export interface Beacon extends BeaconSender {
  readonly run: string
  readonly session: string
  /** body에 run·session·t를 붙여 완성한 이벤트(보내지는 않는다) */
  make(body: BeaconBody): BeaconEvent
  /** make + send. 보낸 이벤트를 돌려준다(HUD에도 넘기기 위해) */
  emit(body: BeaconBody): BeaconEvent
}

export interface BeaconOptions {
  endpoint?: string // (/beacon)
  /** 시험용 주입. 기본은 전역 navigator·fetch */
  sendBeacon?: ((url: string, data: string) => boolean) | null
  fetch?: typeof fetch | null
  now?: () => number
}

/** 페이지를 열 때마다 새 세션 ID. hls.js CMCD sid에도 같은 값을 쓴다(64자 이하) */
export function createSessionId(): string {
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  const hex = (n: number) =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('')
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${hex(4)}-${hex(12)}`
}

export function createBeacon(run: string, session: string, options: BeaconOptions = {}): Beacon {
  const endpoint = options.endpoint ?? '/beacon'
  const now = options.now ?? Date.now
  const sendBeacon =
    options.sendBeacon !== undefined
      ? options.sendBeacon
      : typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function'
        ? (url: string, data: string) => navigator.sendBeacon(url, data)
        : null
  const fetchFn =
    options.fetch !== undefined ? options.fetch : typeof fetch === 'function' ? fetch : null

  const send = (event: BeaconEvent): void => {
    const body = JSON.stringify(event)
    let queued = false
    try {
      queued = sendBeacon ? sendBeacon(endpoint, body) : false
    } catch {
      queued = false
    }
    if (queued || !fetchFn) return
    try {
      void fetchFn(endpoint, {
        method: 'POST',
        body,
        keepalive: true,
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      }).catch(() => undefined)
    } catch {
      // 측정 실패가 재생을 막으면 안 된다
    }
  }

  const make = (body: BeaconBody): BeaconEvent => ({ run, session, t: now(), ...body }) as BeaconEvent

  return {
    run,
    session,
    send,
    make,
    emit(body) {
      const event = make(body)
      send(event)
      return event
    },
  }
}

// ── 모양 검사 (시험과 디버깅용) ─────────────────────────────────────────────

type Check = 'string' | 'number' | 'boolean' | 'object' | 'levelChoice' | `enum:${string}` | `?${string}`

const BASE: Record<string, Check> = {
  run: 'string',
  session: 'string',
  t: 'number',
  mediaTime: '?number',
}

const VARIANTS: Record<BeaconEvent['type'], Record<string, Check>> = {
  session: { ua: 'string', dpr: 'number', screen: 'string', params: 'object' },
  firstFrame: { ms: 'number' },
  stall: { phase: 'enum:start|end', durationMs: '?number' },
  levelRequested: { choice: 'levelChoice', mode: 'enum:smooth|immediate' },
  levelSwitched: { height: 'number', auto: 'boolean', reportedBy: 'enum:engine|videoHeight' },
  cue: {
    phase: 'enum:shown|hidden',
    cueId: 'string',
    scheduledStart: 'number',
    offsetMs: 'number',
    renderer: 'enum:none|native|custom|hls|frame',
  },
  droppedFrames: { dropped: 'number', total: 'number' },
  saved: { key: 'string', value: 'string' },
  error: { fatal: 'boolean', detail: 'string' },
  note: { text: 'string' },
}

const LAB_PARAM_KEYS = ['engine', 'src', 'ladder', 'segments', 'subs', 'lang', 'profile', 'content', 'run']

function checkValue(value: unknown, check: Check): boolean {
  if (check.startsWith('?')) return value === undefined || checkValue(value, check.slice(1) as Check)
  if (check.startsWith('enum:')) return check.slice(5).split('|').includes(value as string)
  if (check === 'levelChoice') return value === 'auto' || [1080, 720, 480, 360].includes(value as number)
  if (check === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (check === 'object') return typeof value === 'object' && value !== null && !Array.isArray(value)
  return typeof value === check
}

/**
 * 값이 계약의 BeaconEvent 모양과 같은지 본다. 같으면 빈 배열, 다르면 무엇이 다른지 적은 문장들.
 * 빠진 키, 타입이 틀린 키, 계약에 없는 키를 모두 잡는다.
 */
export function beaconShapeErrors(value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ['not an object']
  const obj = value as Record<string, unknown>
  const type = obj.type
  if (typeof type !== 'string' || !(type in VARIANTS)) return [`unknown type: ${String(type)}`]
  const spec: Record<string, Check> = { type: 'string', ...BASE, ...VARIANTS[type as BeaconEvent['type']] }
  const errors: string[] = []
  for (const [key, check] of Object.entries(spec)) {
    if (!checkValue(obj[key], check)) errors.push(`${type}.${key}: expected ${check}, got ${JSON.stringify(obj[key])}`)
  }
  for (const key of Object.keys(obj)) {
    if (!(key in spec)) errors.push(`${type}.${key}: not in contract`)
  }
  if (type === 'session' && checkValue(obj.params, 'object')) {
    const params = obj.params as Record<string, unknown>
    for (const key of LAB_PARAM_KEYS) {
      if (!(key in params)) errors.push(`session.params.${key}: missing`)
    }
  }
  return errors
}
