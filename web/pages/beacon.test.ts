import { describe, expect, it } from 'vitest'
import type { BeaconBase } from '../shared/contract.ts'
import { cueEventToBeacon, engineEventToBeacon, epochMs, levelReporter } from './beacon.ts'

const BASE: BeaconBase = { run: 'E3-r1', session: 's1', t: 1_000, mediaTime: 2 }

describe('engineEventToBeacon', () => {
  it('levelSwitched: hls.js는 engine, native·swap은 videoHeight가 보고한다', () => {
    const event = { type: 'levelSwitched', height: 720, auto: false, at: 5 } as const
    expect(engineEventToBeacon(event, BASE, 'hlsjs')).toEqual({
      ...BASE,
      type: 'levelSwitched',
      height: 720,
      auto: false,
      reportedBy: 'engine',
    })
    expect(levelReporter('hlsjs-mms')).toBe('engine')
    expect(levelReporter('native')).toBe('videoHeight')
    expect(levelReporter('swap')).toBe('videoHeight')
  })

  it('stall: durationMs는 정수, start에는 없다', () => {
    expect(engineEventToBeacon({ type: 'stall', phase: 'start', at: 1 }, BASE, 'hlsjs')).toEqual({
      ...BASE,
      type: 'stall',
      phase: 'start',
    })
    expect(engineEventToBeacon({ type: 'stall', phase: 'end', at: 2, durationMs: 812.6 }, BASE, 'hlsjs')).toEqual({
      ...BASE,
      type: 'stall',
      phase: 'end',
      durationMs: 813,
    })
  })

  it('error는 그대로', () => {
    expect(engineEventToBeacon({ type: 'error', fatal: true, detail: 'x', at: 0 }, BASE, 'swap')).toEqual({
      ...BASE,
      type: 'error',
      fatal: true,
      detail: 'x',
    })
  })
})

describe('cueEventToBeacon', () => {
  it('offsetMs = (mediaTime − scheduledStart) × 1000', () => {
    const beacon = cueEventToBeacon(
      { type: 'cueShown', cueId: 'c04', scheduledStart: 4, mediaTime: 4.137, at: 0 },
      BASE,
      'custom',
    )
    expect(beacon).toEqual({
      ...BASE,
      mediaTime: 4.137,
      type: 'cue',
      phase: 'shown',
      cueId: 'c04',
      scheduledStart: 4,
      offsetMs: 137,
      renderer: 'custom',
    })
    expect(cueEventToBeacon({ type: 'cueHidden', cueId: 'c04', scheduledStart: 4, mediaTime: 3.9, at: 0 }, BASE, 'native')).toMatchObject({
      phase: 'hidden',
      offsetMs: -100,
    })
  })
})

describe('epochMs', () => {
  it('performance.now() 값을 Date.now() 기준으로', () => {
    expect(epochMs(250.4, 1_700_000_000_000)).toBe(1_700_000_000_250)
  })
})
