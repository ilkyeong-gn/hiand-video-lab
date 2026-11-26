// results/summarize.mjs 시험: run별 묶기(sid, 시각), 지표 계산, (synthetic) 표시
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadProfiles } from './server.mjs'
import { readJsonl, summarize } from '../results/summarize.mjs'

const base = (run, session) => (t, rest) => ({ run, session, t, ...rest })
const a = base('E5-a-r1', 's1')
const b = base('E1-b-r1', 's2')
const params = (engine, segments, subs, profile) => ({ engine, src: 'pattern', ladder: '4', segments, subs, lang: 'KO', profile, content: 'demo' })

const beacons = [
  a(1000, { type: 'session', ua: 'x', dpr: 3, screen: '390x844', params: params('hlsjs', 'fmp4', 'custom', 'lte-trace') }),
  a(1500, { type: 'firstFrame', ms: 500 }),
  a(1600, { type: 'levelSwitched', height: 1080, auto: true, reportedBy: 'engine' }),
  a(1600, { type: 'levelSwitched', height: 1080, auto: true, reportedBy: 'videoHeight' }),
  a(11500, { type: 'stall', phase: 'start' }),
  a(12500, { type: 'stall', phase: 'end', durationMs: 1000 }),
  a(20000, { type: 'levelSwitched', height: 720, auto: true, reportedBy: 'videoHeight' }),
  a(21000, { type: 'levelSwitched', height: 720, auto: true, reportedBy: 'videoHeight' }),
  a(30000, { type: 'cue', phase: 'shown', cueId: 'c28', scheduledStart: 28, offsetMs: 40, renderer: 'custom' }),
  a(31000, { type: 'cue', phase: 'shown', cueId: 'c30', scheduledStart: 30, offsetMs: -60, renderer: 'custom' }),
  a(31900, { type: 'cue', phase: 'hidden', cueId: 'c30', scheduledStart: 30, offsetMs: 900, renderer: 'custom' }),
  a(33000, { type: 'cue', phase: 'shown', cueId: 'c32', scheduledStart: 32, offsetMs: 100, renderer: 'custom' }),
  a(40000, { type: 'levelSwitched', height: 1080, auto: true, reportedBy: 'videoHeight' }),
  a(61500, { type: 'note', text: 'end' }),
  b(100000, { type: 'session', ua: 'y', dpr: 3, screen: '390x844', params: params('native', 'ts', 'native', 'step-down') }),
  b(100800, { type: 'firstFrame', ms: 800 }),
  b(130800, { type: 'note', text: 'end' }),
]

const req = (t, rest) => ({ t, method: 'GET', status: 200, ms: 0, ...rest })
const requests = [
  req(1000, { path: '/m/1080p/seg_000.m4s', bytes: 10e6, rendition: '1080p', segment: 0, sid: 's1', profile: 'lte-trace' }),
  req(20000, { path: '/m/720p/seg_003.m4s', bytes: 10e6, rendition: '720p', segment: 3, sid: 's1', profile: 'lte-trace' }),
  req(60000, { path: '/m/1080p/seg_009.m4s', bytes: 10e6, ms: 1000, rendition: '1080p', segment: 9, sid: 's1', profile: 'lte-trace' }),
  req(99000, { path: '/m/master.m3u8', bytes: 5e6, profile: 'step-down' }), // sid 없음, 세션 시작 10초 안
  req(120000, { path: '/m/720p/seg_004.ts', bytes: 5e6, rendition: '720p', segment: 4, profile: 'step-down' }),
  req(500000, { path: '/m/720p/seg_005.ts', bytes: 1, rendition: '720p', segment: 5, profile: 'step-down' }), // 어느 run에도 안 들어감
]

const rowOf = (md, run) =>
  md
    .split('\n')
    .find((l) => l.startsWith(`| ${run} `))
    ?.split('|')
    .slice(1, -1)
    .map((c) => c.trim())

test('run별 지표와 (synthetic) 표시', () => {
  const md = summarize({ requests, beacons, profiles: { 'lte-trace': { synthetic: true }, 'step-down': {} } })
  assert.deepEqual(rowOf(md, 'E5-a-r1'), [
    'E5-a-r1',
    'hlsjs L4 fmp4 subs=custom',
    'lte-trace (synthetic)',
    '1',
    '500',
    '1',
    '1.7%', // 1000ms ÷ (61500 - 1500)
    '2', // videoHeight 1080 → 720 → 720 → 1080
    '2', // 서버 1080p → 720p → 1080p
    '40',
    '100',
    '30.0', // 30 MB ÷ 1분
  ])
  assert.deepEqual(rowOf(md, 'E1-b-r1'), [
    'E1-b-r1',
    'native L4 ts subs=native',
    'step-down',
    '1',
    '800',
    '0',
    '0.0%',
    '0',
    '0',
    '—',
    '—',
    '28.6', // 10 MB ÷ 21초
  ])
  assert.match(md, /run을 정하지 못한 요청 1줄/)
})

test('실제 profiles.json의 lte-trace는 synthetic으로 표시된다', () => {
  const profiles = loadProfiles()
  const md = summarize({ requests: [], beacons: beacons.slice(0, 2), profiles })
  assert.equal(rowOf(md, 'E5-a-r1')[2], 'lte-trace (synthetic)')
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
