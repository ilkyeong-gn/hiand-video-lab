// results/summarize.mjs 시험: run별 묶기(sid, 정확한 세션 구간 → 여유 구간), 지표 계산, (synthetic) 표시
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { readJsonl, summarize } from '../results/summarize.mjs'
import { loadProfiles } from './server.mjs'

const base = (run, session) => (t, rest) => ({ run, session, t, ...rest })
const params = (engine, segments, subs, profile) => ({ engine, src: 'pattern', ladder: '4', segments, subs, lang: 'KO', profile, content: 'demo' })
const req = (t, rest) => ({ t, method: 'GET', status: 200, ms: 0, ...rest })
const PROFILES = { 'lte-trace': { synthetic: true }, 'step-down': {} }

const rowOf = (md, run) =>
  md
    .split('\n')
    .find((l) => l.startsWith(`| ${run} `))
    ?.split('|')
    .slice(1, -1)
    .map((c) => c.trim())

// run A: hls.js, /admin/profile로 lte-trace를 걸어 비콘 params.profile은 none
const a = base('E5-a-r1', 's1')
const beaconsA = [
  a(1000, { type: 'session', ua: 'x', dpr: 3, screen: '390x844', params: params('hlsjs', 'fmp4', 'custom', 'none') }),
  a(1500, { type: 'firstFrame', ms: 500, mediaTime: 0 }),
  a(1600, { type: 'levelSwitched', height: 1080, auto: true, reportedBy: 'engine' }),
  a(1600, { type: 'levelSwitched', height: 1080, auto: true, reportedBy: 'videoHeight' }),
  a(11500, { type: 'stall', phase: 'start', mediaTime: 10 }),
  a(12500, { type: 'stall', phase: 'end', durationMs: 1000, mediaTime: 10 }),
  a(20000, { type: 'levelSwitched', height: 720, auto: true, reportedBy: 'videoHeight' }),
  a(21000, { type: 'levelSwitched', height: 720, auto: true, reportedBy: 'videoHeight' }),
  a(30000, { type: 'cue', phase: 'shown', cueId: 'c28', scheduledStart: 28, offsetMs: 40, renderer: 'custom' }),
  a(31000, { type: 'cue', phase: 'shown', cueId: 'c30', scheduledStart: 30, offsetMs: -60, renderer: 'custom' }),
  a(31900, { type: 'cue', phase: 'hidden', cueId: 'c30', scheduledStart: 30, offsetMs: 1800, renderer: 'custom' }), // hidden은 큐 길이만큼
  a(33000, { type: 'cue', phase: 'shown', cueId: 'c32', scheduledStart: 32, offsetMs: 100, renderer: 'custom' }),
  a(40000, { type: 'levelSwitched', height: 1080, auto: true, reportedBy: 'videoHeight' }),
  a(50000, { type: 'stall', phase: 'start', mediaTime: 47 }),
  a(50500, { type: 'stall', phase: 'end', mediaTime: 47 }), // durationMs 없음 → start부터 500ms
  a(61500, { type: 'note', text: 'end', mediaTime: 60 }),
]
const requestsA = [
  req(1000, { path: '/m/1080p/seg_000.m4s', bytes: 10e6, rendition: '1080p', segment: 0, sid: 's1', profile: 'lte-trace' }),
  req(20000, { path: '/m/720p/seg_003.m4s', bytes: 10e6, rendition: '720p', segment: 3, sid: 's1', profile: 'lte-trace' }),
  req(25000, { path: '/m/480p/seg_004.m4s', bytes: 5e5, rendition: '480p', segment: 4, sid: 's1', profile: 'lte-trace', aborted: true }),
  req(26000, { path: '/m/360p/seg_004.m4s', method: 'HEAD', bytes: 0, rendition: '360p', segment: 4, sid: 's1', profile: 'lte-trace' }),
  req(27000, { path: '/m/360p/seg_004.m4s', bytes: 0, rendition: '360p', segment: 4, sid: 's1', profile: 'lte-trace' }),
  req(60000, { path: '/m/1080p/seg_009.m4s', bytes: 10e6, ms: 1000, rendition: '1080p', segment: 9, sid: 's1', profile: 'lte-trace' }),
]

// run B: iOS native(sid 없음), 끊김이 회복되지 않고 끝남
const b = base('E1-b-r1', 's2')
const beaconsB = [
  b(100000, { type: 'session', ua: 'y', dpr: 3, screen: '390x844', params: params('native', 'ts', 'native', 'step-down') }),
  b(100800, { type: 'firstFrame', ms: 800, mediaTime: 0 }),
  b(125000, { type: 'stall', phase: 'start', mediaTime: 24 }),
  b(130800, { type: 'note', text: 'gave up', mediaTime: 24 }),
]
const requestsB = [
  req(99000, { path: '/m/master.m3u8', bytes: 4e6, profile: 'step-down' }), // 첫 비콘보다 1초 먼저(여유 구간)
  req(120000, { path: '/m/720p/seg_004.ts', bytes: 4e6, rendition: '720p', segment: 4, profile: 'step-down' }),
]

// run C: swap, 같은 run에 페이지를 두 번 연다(sid 없음). 세션 사이 화질 차이는 변경이 아니다
const c3 = base('E2b-c-r1', 's3')
const c4 = base('E2b-c-r1', 's4')
const beaconsC = [
  c3(200000, { type: 'session', ua: 'z', dpr: 3, screen: '390x844', params: params('swap', 'fmp4', 'custom', 'none') }),
  c3(230000, { type: 'note', text: 'end', mediaTime: 30 }),
  c4(240000, { type: 'session', ua: 'z', dpr: 3, screen: '390x844', params: params('swap', 'fmp4', 'custom', 'none') }),
  c4(270000, { type: 'note', text: 'end', mediaTime: 30 }),
]
const requestsC = [
  req(200500, { path: '/m/720p/seg_000.m4s', bytes: 1e6, rendition: '720p', segment: 0, profile: 'none' }),
  req(229000, { path: '/m/720p/seg_005.m4s', bytes: 1e6, rendition: '720p', segment: 5, profile: 'none' }),
  req(240500, { path: '/m/1080p/seg_000.m4s', bytes: 1e6, rendition: '1080p', segment: 0, profile: 'none' }),
  req(269000, { path: '/m/1080p/seg_005.m4s', bytes: 1e6, rendition: '1080p', segment: 5, profile: 'none' }),
]

// run D: C의 두 번째 세션이 끝나고 8초 뒤에 시작. 경계 근처 요청은 정확한 구간이 먼저다
const d = base('E2b-d-r1', 's5')
const beaconsD = [
  d(278000, { type: 'session', ua: 'z', dpr: 3, screen: '390x844', params: params('swap', 'fmp4', 'custom', 'none') }),
  d(300000, { type: 'note', text: 'end', mediaTime: 20 }),
]
const requestsD = [
  req(279000, { path: '/m/1080p/seg_000.m4s', bytes: 2e6, rendition: '1080p', segment: 0, profile: 'none' }), // s5 안, s4 여유 구간 안
  req(275000, { path: '/m/1080p/seg_000.m4s', bytes: 1, rendition: '1080p', segment: 0, profile: 'none' }), // 둘 다 여유 구간 → 못 정함
  req(500000, { path: '/m/720p/seg_005.ts', bytes: 1, rendition: '720p', segment: 5, profile: 'none' }), // 어느 세션과도 멂
]

const md = summarize({
  requests: [...requestsA, ...requestsB, ...requestsC, ...requestsD],
  beacons: [...beaconsA, ...beaconsB, ...beaconsC, ...beaconsD],
  profiles: PROFILES,
})

describe('summarize', () => {
  test('run A: 프로필은 서버 적용값, 끊김(durationMs 없는 end 포함), 중단·HEAD·0바이트 뺀 렌디션 변경, MB/분은 시청 시간 기준', () => {
    assert.deepEqual(rowOf(md, 'E5-a-r1'), [
      'E5-a-r1',
      'hlsjs L4 fmp4 subs=custom',
      'lte-trace (synthetic)', // 비콘 params.profile은 none
      '1',
      '500',
      '2',
      '2.5%', // (1000 + 500)ms ÷ (61500 - 1500)
      '2', // videoHeight 1080 → 720 → 720 → 1080
      '2', // 1080p → 720p → 1080p (480p 중단, 360p HEAD·0바이트는 뺀다)
      '40', // shown만: 40, -60, 100
      '100',
      '30.5', // 30.5 MB ÷ 시청 60초
    ])
  })

  test('run B: end 없는 끊김은 세션 끝까지, 미회복 표시. sid 없는 요청은 시각으로', () => {
    assert.deepEqual(rowOf(md, 'E1-b-r1'), [
      'E1-b-r1',
      'native L4 ts subs=native',
      'step-down',
      '1',
      '800',
      '1 (미회복 1)',
      '19.3%', // 5800ms ÷ 30000ms
      '0',
      '0',
      '—',
      '—',
      '20.0', // 8 MB ÷ 시청 24초
    ])
  })

  test('run C: 렌디션 변경은 세션별로 센다(세션 사이 720p → 1080p는 변경이 아니다)', () => {
    const row = rowOf(md, 'E2b-c-r1')
    assert.equal(row[3], '2')
    assert.equal(row[8], '0')
    assert.equal(row[11], '4.0') // 4 MB ÷ 시청 60초
  })

  test('run D: 정확한 세션 구간이 여유 구간보다 먼저다', () => {
    const row = rowOf(md, 'E2b-d-r1')
    assert.equal(row[11], '6.0') // 279000의 2 MB만 D에 붙는다 ÷ 시청 20초
    assert.match(md, /run을 정하지 못한 요청 2줄/) // 275000(두 여유 구간), 500000(멂)
  })

  test('실제 profiles.json의 lte-trace는 synthetic으로 표시된다', () => {
    const out = summarize({ requests: requestsA, beacons: beaconsA, profiles: loadProfiles() })
    assert.equal(rowOf(out, 'E5-a-r1')[2], 'lte-trace (synthetic)')
  })

  test('요청이 없으면 비콘 params.profile, mediaTime이 없으면 MB/분은 —', () => {
    const out = summarize({ requests: [], beacons: beaconsB.map(({ mediaTime, ...e }) => e), profiles: PROFILES })
    const row = rowOf(out, 'E1-b-r1')
    assert.equal(row[2], 'step-down')
    assert.equal(row[11], '—')
  })

  test('빈 입력과 깨진 줄', () => {
    assert.match(summarize({ requests: [], beacons: [] }), /결과 없음/)
    const dir = mkdtempSync(join(tmpdir(), 'lab-sum-'))
    try {
      writeFileSync(join(dir, 'b.jsonl'), '{"a":1}\nnot json\n\n{"b":2}\n')
      assert.deepEqual(readJsonl(join(dir, 'b.jsonl')), { rows: [{ a: 1 }, { b: 2 }], bad: 1 })
      assert.deepEqual(readJsonl(join(dir, 'missing.jsonl')), { rows: [], bad: 0 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
