import { describe, expect, it } from 'vitest'
import type { CueEvent } from '../shared/contract'
import { CueTracker, cueBeaconBody, cueIdOf, cueOffsetMs, scheduledMark, scheduledStartOf, toServiceLanguage } from './cue'
import { masterFor } from './index'

describe('scheduledMark: 문장 앞 예정 시각 [SS.s]', () => {
  it('초와 분:초를 읽는다', () => {
    expect(scheduledMark('[04.0] 자막 4')).toBe(4)
    expect(scheduledMark('  [10.5] cue')).toBe(10.5)
    expect(scheduledMark('[01:23.0] 자막 41')).toBe(83)
    expect(scheduledMark('[1:02:03.5] 긴 영상')).toBe(3723.5)
  })
  it('scheduledStartOf: 문장 앞 표시가 있으면 그 값(엔진이 큐 시간을 옮겨도), 없으면 cue.startTime', () => {
    expect(scheduledStartOf({ startTime: 3.4, text: '[02.0] 밀린 큐' })).toBe(2)
    expect(scheduledStartOf({ startTime: 3.4, text: '표시 없음' })).toBe(3.4)
    expect(scheduledStartOf({ startTime: 3.4 })).toBe(3.4)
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
    expect(toServiceLanguage('English')).toBe('EN') // NAME·label
    expect(toServiceLanguage('한국어')).toBe('KO')
    expect(toServiceLanguage('fr')).toBeNull()
    expect(toServiceLanguage(undefined)).toBeNull()
  })
})

describe('CueTracker: 연속 재생 중 새로 시작한 큐만 잰다', () => {
  const c00 = { id: 'c00', startTime: 0, endTime: 1.8, text: '[00.0] 0' }
  const c02 = { id: 'c02', startTime: 2, endTime: 3.8, text: '[02.0] 2' }
  const c03 = { id: 'c03', startTime: 3, endTime: 4, text: '[03.0] 3' }
  const c04 = { id: 'c04', startTime: 4, endTime: 5.8, text: '[04.0] 4' }
  const c06 = { id: 'c06', startTime: 6, endTime: 7.8, text: '[06.0] 6' }
  const c08 = { id: 'c08', startTime: 8, endTime: 9.8, text: '[08.0] 8' }
  const log = () => {
    const out: string[] = []
    return { out, emit: (e: CueEvent) => out.push(`${e.type}:${e.cueId}@${e.mediaTime}`) }
  }

  it('시작 시각이 기준 시각 뒤인 큐는 cueShown·cueHidden, 같은 큐가 계속 보이면 아무것도 내지 않는다', () => {
    const t = new CueTracker(0)
    const out: CueEvent[] = []
    t.update([c02], 2.02, 40, (e) => out.push(e))
    t.update([c02], 2.5, 41, (e) => out.push(e))
    t.update([], 3.81, 50, (e) => out.push(e))
    expect(out).toEqual([
      { type: 'cueShown', cueId: 'c02', scheduledStart: 2, mediaTime: 2.02, at: 40 },
      { type: 'cueHidden', cueId: 'c02', scheduledStart: 2, mediaTime: 3.81, at: 50 },
    ])
  })

  it('붙일 때 이미 시작 시각인 c00은 재지 않는다(오탐 없음)', () => {
    const t = new CueTracker(0)
    const { out, emit } = log()
    t.update([c00], 0, 0, emit)
    t.update([], 1.8, 0, emit)
    expect(out).toEqual([])
  })

  it('겹치는 큐(두 줄)는 시작 순서로 내고, 숨김을 먼저 낸다', () => {
    const t = new CueTracker(1)
    const { out, emit } = log()
    t.update([c02], 2, 0, emit)
    t.update([c03, c02], 3, 0, emit)
    t.update([c04], 4, 0, emit)
    expect(out).toEqual(['cueShown:c02@2', 'cueShown:c03@3', 'cueHidden:c02@4', 'cueHidden:c03@4', 'cueShown:c04@4'])
  })

  it('탐색: seeking부터 seeked까지 아무것도 내지 않고, 큐 중간으로 들어간 큐는 재지 않으며, 그 뒤 새 큐는 잰다', () => {
    const t = new CueTracker(0)
    const { out, emit } = log()
    t.update([c04], 4.01, 0, emit) // 연속 재생: 잰다
    t.suspend() // seeking (4.5 → 7.0)
    t.update([c06], 7, 0, emit) // 탐색 중 cuechange
    t.resync([c06], 7) // seeked
    t.update([], 7.8, 0, emit) // 알리지 않은 큐의 끝은 내지 않는다
    t.update([c08], 8.01, 0, emit)
    expect(out).toEqual(['cueShown:c04@4.01', 'cueShown:c08@8.01'])
  })

  it('cuechange가 seeked 뒤에 와도 큐 중간으로 들어간 큐는 재지 않는다', () => {
    const t = new CueTracker(0)
    const { out, emit } = log()
    t.suspend()
    t.resync([], 7) // seeked가 먼저
    t.update([c06], 7, 0, emit) // 그 뒤 cuechange: 시작 6.0 ≤ 기준 7.0
    expect(out).toEqual([])
    expect(t.size).toBe(1)
  })

  it('소스 교체(swap): emptied에서 currentTime=0이 되어도 c00·cueHidden을 내지 않는다', () => {
    const t = new CueTracker(0)
    const { out, emit } = log()
    t.update([c04], 4.0, 0, emit)
    t.suspend() // emptied
    t.update([c00], 0, 0, emit) // 위치가 0으로 돌아간 순간
    t.update([], 0, 0, emit)
    t.resync([c04], 5.2) // loadedmetadata에서 위치를 되살린 뒤 seeked
    t.update([], 5.8, 0, emit)
    t.update([c06], 6.01, 0, emit)
    expect(out).toEqual(['cueShown:c04@4', 'cueShown:c06@6.01'])
  })

  it('언어 전환: 새 트랙을 늦게 불러와 이미 시작한 큐가 보여도 재지 않는다', () => {
    const t = new CueTracker(0)
    const { out, emit } = log()
    t.update([c04], 4.0, 0, emit)
    t.resync([], 4.5) // select(EN): 새 트랙은 아직 비었다
    t.update([{ ...c04, text: '[04.0] cue 4' }], 4.8, 0, emit) // VTT를 받은 뒤
    t.update([], 5.8, 0, emit)
    t.update([c06], 6.0, 0, emit)
    expect(out).toEqual(['cueShown:c04@4', 'cueShown:c06@6'])
  })

  it('큐 시간이 통째로 밀리면(X-TIMESTAMP-MAP 오류) 예정 시각 [SS.s] 기준으로 어긋남이 드러난다', () => {
    const t = new CueTracker(0)
    const shifted = { id: 'c02', startTime: 3.4, endTime: 5.2, text: '[02.0] 2' }
    const out: CueEvent[] = []
    t.update([shifted], 3.41, 0, (e) => out.push(e))
    expect(out[0]).toMatchObject({ cueId: 'c02', scheduledStart: 2, mediaTime: 3.41 })
    expect(cueBeaconBody(out[0]!, 'hls').offsetMs).toBe(1410)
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
