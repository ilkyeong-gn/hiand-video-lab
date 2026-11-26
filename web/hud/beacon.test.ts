import { describe, expect, it, vi } from 'vitest'
import type { BeaconEvent, LabParams } from '../shared/contract'
import { beaconShapeErrors, createBeacon, createSessionId } from './beacon'

const params: LabParams = {
  engine: 'hlsjs',
  src: 'pattern',
  ladder: '4',
  segments: 'fmp4',
  subs: 'custom',
  lang: 'KO',
  profile: 'step-down',
  content: 'demo',
  run: 'E4-r1',
}

describe('createBeacon: 보내기', () => {
  it('navigator.sendBeacon("/beacon", JSON 한 줄)로 보낸다', () => {
    const sendBeacon = vi.fn(() => true)
    const fetchFn = vi.fn()
    const beacon = createBeacon('E4-r1', 'sid-1', { sendBeacon, fetch: fetchFn as unknown as typeof fetch, now: () => 1700 })
    const event = beacon.emit({ type: 'cue', phase: 'shown', cueId: 'c04', scheduledStart: 4, offsetMs: 21, renderer: 'custom', mediaTime: 4.021 })
    expect(sendBeacon).toHaveBeenCalledTimes(1)
    const [url, body] = sendBeacon.mock.calls[0] as unknown as [string, string]
    expect(url).toBe('/beacon')
    expect(body).not.toContain('\n')
    expect(JSON.parse(body)).toEqual({
      run: 'E4-r1',
      session: 'sid-1',
      t: 1700,
      type: 'cue',
      phase: 'shown',
      cueId: 'c04',
      scheduledStart: 4,
      offsetMs: 21,
      renderer: 'custom',
      mediaTime: 4.021,
    })
    expect(JSON.parse(body)).toEqual(event)
    expect(beaconShapeErrors(JSON.parse(body))).toEqual([])
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('sendBeacon이 false를 주거나 던지면 fetch(keepalive)로 다시 보낸다', () => {
    for (const sendBeacon of [vi.fn(() => false), vi.fn(() => { throw new TypeError('blocked') })]) {
      const fetchFn = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })))
      const beacon = createBeacon('r', 's', { sendBeacon, fetch: fetchFn as unknown as typeof fetch })
      const event: BeaconEvent = { run: 'r', session: 's', t: 1, type: 'note', text: '한 줄\n둘' }
      beacon.send(event)
      expect(fetchFn).toHaveBeenCalledTimes(1)
      const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
      expect(url).toBe('/beacon')
      expect(init).toMatchObject({ method: 'POST', keepalive: true })
      expect(init.body).toBe(JSON.stringify(event))
      expect(String(init.body)).not.toContain('\n') // 문자열 안 줄바꿈은 \n 으로 이스케이프된다
    }
  })

  it('sendBeacon이 없는 환경도 fetch로 보낸다. fetch 실패는 삼킨다', async () => {
    const fetchFn = vi.fn(() => Promise.reject(new Error('offline')))
    const beacon = createBeacon('r', 's', { sendBeacon: null, fetch: fetchFn as unknown as typeof fetch })
    expect(() => beacon.emit({ type: 'firstFrame', ms: 812 })).not.toThrow()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    await Promise.resolve()
  })

  it('세션 ID는 페이지마다 새로, CMCD sid로 쓸 수 있게 64자 이하', () => {
    const a = createSessionId()
    const b = createSessionId()
    expect(a).not.toBe(b)
    expect(a.length).toBeLessThanOrEqual(64)
    expect(a).toMatch(/^[0-9a-f-]+$/)
  })
})

describe('beaconShapeErrors: 계약 BeaconEvent 모양', () => {
  const base = { run: 'r', session: 's', t: 1 }
  const valid: BeaconEvent[] = [
    { ...base, type: 'session', ua: 'UA', dpr: 3, screen: '390x844', params },
    { ...base, type: 'firstFrame', ms: 640, mediaTime: 0 },
    { ...base, type: 'stall', phase: 'start' },
    { ...base, type: 'stall', phase: 'end', durationMs: 1200 },
    { ...base, type: 'levelRequested', choice: 720, mode: 'smooth' },
    { ...base, type: 'levelRequested', choice: 'auto', mode: 'immediate' },
    { ...base, type: 'levelSwitched', height: 1080, auto: true, reportedBy: 'videoHeight' },
    { ...base, type: 'cue', phase: 'hidden', cueId: 'c02', scheduledStart: 2, offsetMs: 1801, renderer: 'native' },
    { ...base, type: 'cue', phase: 'shown', cueId: 'c04', scheduledStart: 4, offsetMs: 12, renderer: 'frame' },
    { ...base, type: 'droppedFrames', dropped: 3, total: 360 },
    { ...base, type: 'saved', key: 'video-lab.quality', value: '720' },
    { ...base, type: 'error', fatal: false, detail: 'networkError/fragLoadError' },
    { ...base, type: 'note', text: 'hi' },
  ]
  it.each(valid.map((e) => [e.type, e] as const))('%s 는 통과', (_type, event) => {
    expect(beaconShapeErrors(JSON.parse(JSON.stringify(event)))).toEqual([])
  })

  it('빠진 키, 틀린 타입, 계약에 없는 키, 모르는 종류를 잡는다', () => {
    expect(beaconShapeErrors({ ...base, type: 'cue', phase: 'shown', cueId: 'c02', scheduledStart: 2, renderer: 'custom' })).toEqual([
      'cue.offsetMs: expected number, got undefined',
    ])
    expect(beaconShapeErrors({ ...base, type: 'firstFrame', ms: '640' })).toEqual(['firstFrame.ms: expected number, got "640"'])
    expect(beaconShapeErrors({ ...base, type: 'note', text: 'x', extra: 1 })).toEqual(['note.extra: not in contract'])
    expect(beaconShapeErrors({ ...base, type: 'levelRequested', choice: 540, mode: 'smooth' })).toHaveLength(1)
    expect(beaconShapeErrors({ ...base, type: 'cue', phase: 'shown', cueId: 'c', scheduledStart: 2, offsetMs: 1, renderer: 'ass' })).toHaveLength(1)
    expect(beaconShapeErrors({ run: 'r', session: 's', type: 'note', text: 'x' })).toEqual(['note.t: expected number, got undefined'])
    expect(beaconShapeErrors({ ...base, type: 'bogus' })).toEqual(['unknown type: bogus'])
    expect(beaconShapeErrors('{"type":"note"}')).toEqual(['not an object'])
    const { run: _drop, ...noRun } = params
    expect(beaconShapeErrors({ ...base, type: 'session', ua: 'UA', dpr: 2, screen: '1x1', params: noRun })).toEqual([
      'session.params.run: missing',
    ])
  })
})
