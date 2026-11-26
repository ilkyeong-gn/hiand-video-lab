import { describe, expect, it } from 'vitest'
import type { CueEvent } from '../shared/contract'
import { CueDiff, cueBeaconBody, cueIdOf, cueOffsetMs, scheduledMark, toServiceLanguage } from './cue'
import { masterFor } from './index'

describe('scheduledMark: 문장 앞 예정 시각 [SS.s]', () => {
  it('초와 분:초를 읽는다', () => {
    expect(scheduledMark('[04.0] 자막 4')).toBe(4)
    expect(scheduledMark('  [10.5] cue')).toBe(10.5)
    expect(scheduledMark('[01:23.0] 자막 41')).toBe(83)
  })
  it('표시가 없으면 null', () => {
    expect(scheduledMark('자막 4')).toBeNull()
    expect(scheduledMark('가운데 [04.0]')).toBeNull()
  })
})

describe('cueIdOf: VTT 큐 ID 읽기', () => {
  it('VTT에 적힌 c<초> ID를 그대로 쓴다', () => {
    expect(cueIdOf({ id: 'c04', startTime: 4, text: '[04.0] 자막 4' })).toBe('c04')
    expect(cueIdOf({ id: 'c120', startTime: 120, text: 'x' })).toBe('c120')
  })
  it('hls.js가 불연속 구간에서 붙이는 접두를 뗀다', () => {
    expect(cueIdOf({ id: 'hlsjscc1_c06', startTime: 6, text: '[06.0] cue 6' })).toBe('c06')
  })
  it('ID가 없거나 엔진이 만든 해시면 문장 앞 예정 시각으로 만든다', () => {
    expect(cueIdOf({ id: '', startTime: 8.04, text: '[08.0] cue 8' })).toBe('c08')
    expect(cueIdOf({ id: '-1923871029384', startTime: 2, text: '[02.0] cue 2' })).toBe('c02')
    expect(cueIdOf({ startTime: 0, text: '[00.0] 자막 0' })).toBe('c00')
  })
  it('둘 다 없으면 원래 ID, 그것도 없으면 시작 시각', () => {
    expect(cueIdOf({ id: 'intro', startTime: 1, text: '안녕' })).toBe('intro')
    expect(cueIdOf({ id: '', startTime: 1.5, text: '안녕' })).toBe('t1.500')
  })
})

describe('cueOffsetMs: 어긋남 = (mediaTime − scheduledStart) × 1000', () => {
  it('늦으면 양수, 이르면 음수, 정수 ms', () => {
    expect(cueOffsetMs(4.0191, 4)).toBe(19)
    expect(cueOffsetMs(3.95, 4)).toBe(-50)
    expect(cueOffsetMs(10, 10)).toBe(0)
    expect(cueOffsetMs(2.0004, 2)).toBe(0)
  })
})

describe('cueBeaconBody', () => {
  it('CueEvent를 계약의 cue 비콘 본문으로 바꾼다', () => {
    const shown: CueEvent = { type: 'cueShown', cueId: 'c04', scheduledStart: 4, mediaTime: 4.12, at: 100 }
    expect(cueBeaconBody(shown, 'custom')).toEqual({
      type: 'cue',
      phase: 'shown',
      cueId: 'c04',
      scheduledStart: 4,
      offsetMs: 120,
      renderer: 'custom',
      mediaTime: 4.12,
    })
    const hidden: CueEvent = { ...shown, type: 'cueHidden', mediaTime: 5.81 }
    expect(cueBeaconBody(hidden, 'hls')).toMatchObject({ phase: 'hidden', offsetMs: 1810, renderer: 'hls' })
  })
})

describe('toServiceLanguage', () => {
  it('파일 이름·BCP 47·계약 표기를 모두 읽는다', () => {
    expect(toServiceLanguage('ko')).toBe('KO')
    expect(toServiceLanguage('zh-Hans')).toBe('ZH_HANS')
    expect(toServiceLanguage('zh-hant')).toBe('ZH_HANT')
    expect(toServiceLanguage('ZH_HANT')).toBe('ZH_HANT')
    expect(toServiceLanguage('zh-TW')).toBe('ZH_HANT')
    expect(toServiceLanguage('es-419')).toBe('ES')
    expect(toServiceLanguage('fr')).toBeNull()
    expect(toServiceLanguage(undefined)).toBeNull()
  })
})

describe('CueDiff: 보이는 큐 바뀜', () => {
  const c00 = { id: 'c00', startTime: 0, endTime: 1.8, text: '[00.0] 0' }
  const c02 = { id: 'c02', startTime: 2, endTime: 3.8, text: '[02.0] 2' }
  const c03 = { id: 'c03', startTime: 3, endTime: 4, text: '[03.0] 3' }

  it('새로 보이면 cueShown, 사라지면 cueHidden. 그대로면 아무것도 내지 않는다', () => {
    const diff = new CueDiff()
    const out: CueEvent[] = []
    diff.update([c00], 0.01, 10, (e) => out.push(e))
    diff.update([c00], 0.5, 20, (e) => out.push(e))
    diff.update([], 1.81, 30, (e) => out.push(e))
    diff.update([c02], 2.02, 40, (e) => out.push(e))
    expect(out).toEqual([
      { type: 'cueShown', cueId: 'c00', scheduledStart: 0, mediaTime: 0.01, at: 10 },
      { type: 'cueHidden', cueId: 'c00', scheduledStart: 0, mediaTime: 1.81, at: 30 },
      { type: 'cueShown', cueId: 'c02', scheduledStart: 2, mediaTime: 2.02, at: 40 },
    ])
  })

  it('겹치는 큐(두 줄)는 시작 순서로 내고, 숨김을 먼저 낸다', () => {
    const diff = new CueDiff()
    const out: string[] = []
    const emit = (e: CueEvent) => out.push(`${e.type}:${e.cueId}`)
    diff.update([c00], 0, 0, emit)
    diff.update([c03, c02], 3, 0, emit)
    expect(out).toEqual(['cueShown:c00', 'cueHidden:c00', 'cueShown:c02', 'cueShown:c03'])
    expect(diff.size).toBe(2)
    diff.clear(3.5, 0, emit)
    expect(out.slice(-2)).toEqual(['cueHidden:c02', 'cueHidden:c03'])
    expect(diff.size).toBe(0)
  })
})

describe('masterFor', () => {
  it('subs=hls면 master-subs.m3u8을 쓴다', () => {
    expect(masterFor('hls', '/media/pattern/ladder-4/fmp4/master.m3u8')).toBe('/media/pattern/ladder-4/fmp4/master-subs.m3u8')
    expect(masterFor('hls', '/media/tos/ladder-2/ts/master.m3u8?profile=step-down')).toBe(
      '/media/tos/ladder-2/ts/master-subs.m3u8?profile=step-down',
    )
    expect(masterFor('custom', '/media/pattern/ladder-4/fmp4/master.m3u8')).toBe('/media/pattern/ladder-4/fmp4/master.m3u8')
    expect(masterFor('hls', '/media/pattern/ladder-4/fmp4/master-720p.m3u8')).toBe('/media/pattern/ladder-4/fmp4/master-720p.m3u8')
  })
})
