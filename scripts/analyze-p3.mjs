// 감독자 소유(P3). results/beacons.jsonl·requests.jsonl을 HIAND-1518 질문별로 묶어 results/p3-report.md를 쓴다.
// 사용: node scripts/analyze-p3.mjs [--exclude <run 접두어>,...]
import { readFileSync, writeFileSync } from 'node:fs'

const ROOT = new URL('../', import.meta.url)
const jsonl = (f) => {
  try {
    return readFileSync(new URL(`results/${f}`, ROOT), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  } catch {
    return []
  }
}
const excludeArg = process.argv.indexOf('--exclude')
const excludes = excludeArg > 0 ? process.argv[excludeArg + 1].split(',') : []
const beacons = jsonl('beacons.jsonl').filter((b) => b.run && !excludes.some((x) => b.run.startsWith(x)))
const requests = jsonl('requests.jsonl')

const median = (xs) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const pct = (xs, p) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]
}
const fmt = (v, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? '—' : Number(v).toFixed(d))

// run → 실험·조건·플랫폼
function parseRun(run) {
  const m = run.match(/^(E\d+[ab]?)-(.*)-([a-z0-9]+)-r(\d+)$/)
  if (!m) return null
  const [, exp, key, tag, rep] = m
  const platform = /ios/.test(tag) ? 'iOS' : /and/.test(tag) ? 'Android' : tag
  return { exp, key, tag, rep: Number(rep), platform, condition: `${exp}-${key}-${tag}` }
}

const runs = new Map()
for (const b of beacons) {
  const info = parseRun(b.run)
  if (!info) continue
  if (!runs.has(b.run)) runs.set(b.run, { run: b.run, ...info, events: [] })
  runs.get(b.run).events.push(b)
}

function analyzeRun(r) {
  const ev = [...r.events].sort((a, b) => a.t - b.t)
  const session = ev.find((e) => e.type === 'session')
  const params = session?.params ?? {}
  const firstFrame = ev.find((e) => e.type === 'firstFrame')
  const t0 = ev.find((e) => e.type === 'playing' || e.type === 'firstFrame')?.t ?? ev[0].t
  const tEnd = (ev.find((e) => e.type === 'note' && /^autopilot (end|timeout)/.test(e.text ?? '')) ?? ev.at(-1)).t
  // 끊김 구간
  const stalls = []
  let open = null
  for (const e of ev) {
    if (e.type !== 'stall') continue
    if (e.phase === 'start') open = e.t
    else if (e.phase === 'end' && open !== null) {
      stalls.push({ from: open, to: e.durationMs !== undefined ? open + e.durationMs : e.t })
      open = null
    }
  }
  if (open !== null) stalls.push({ from: open, to: tEnd, unrecovered: true })
  const stallMs = stalls.reduce((s, x) => s + (x.to - x.from), 0)
  const playMs = Math.max(1, tEnd - t0)
  // 화면 화질: hls.js는 videoHeight 보고만, 나머지는 전부
  const engineKind = params.engine
  const switched = ev.filter(
    (e) => e.type === 'levelSwitched' && (engineKind?.startsWith('hlsjs') ? e.reportedBy === 'videoHeight' : true),
  )
  const requestsEv = ev.filter((e) => e.type === 'levelRequested')
  // 수동 전환마다: 지연, 그동안 끊김, 고정 유지
  const manual = []
  requestsEv.forEach((req, i) => {
    if (req.choice === 'auto') return
    const nextReq = requestsEv[i + 1]?.t ?? tEnd
    const hit = switched.find((s) => s.t >= req.t && s.height === req.choice && s.t <= nextReq)
    const windowEnd = (hit?.t ?? req.t + 10_000) + 3000
    const stallInSwitch = stalls
      .filter((s) => s.to > req.t && s.from < windowEnd)
      .reduce((sum, s) => sum + (Math.min(s.to, windowEnd) - Math.max(s.from, req.t)), 0)
    const afterHit = hit ? switched.filter((s) => s.t > hit.t && s.t < nextReq) : []
    manual.push({
      choice: req.choice,
      mode: req.mode,
      latencyMs: hit ? hit.t - req.t : null,
      stallMs: stallInSwitch,
      held: hit ? afterHit.every((s) => s.height === req.choice) : false,
    })
  })
  const cues = ev.filter((e) => e.type === 'cue' && e.phase === 'shown').map((e) => e.offsetMs)
  const heights = switched.map((s) => s.height).filter(Boolean)
  const sid = session?.session
  const req = requests.filter((q) => q.sid === sid && q.rendition && /seg_/.test(q.path) && !q.aborted)
  const renditions = [...new Set(req.map((q) => q.rendition))]
  const bytes = requests.filter((q) => q.sid === sid).reduce((s, q) => s + (q.bytes ?? 0), 0)
  return {
    ...r,
    params,
    firstFrameMs: firstFrame?.ms ?? null,
    started: Boolean(firstFrame),
    stallCount: stalls.length,
    unrecovered: stalls.filter((s) => s.unrecovered).length,
    stallRatio: stallMs / playMs,
    switches: Math.max(0, heights.length - 1),
    minHeight: heights.length ? Math.min(...heights) : null,
    manual,
    cues,
    renditions,
    mbPerMin: bytes / 1e6 / (playMs / 60_000),
    errors: ev.filter((e) => e.type === 'error').map((e) => e.detail),
  }
}

const analyzed = [...runs.values()].map(analyzeRun)
const byCondition = new Map()
for (const a of analyzed) {
  if (!byCondition.has(a.condition)) byCondition.set(a.condition, [])
  byCondition.get(a.condition).push(a)
}

const out = []
const line = (s = '') => out.push(s)
line(`# P3 시뮬레이터 결과 (HIAND-1518)`)
line()
line(`생성: ${new Date().toISOString()} · 회차 ${analyzed.length}개 · 조건 ${byCondition.size}개${excludes.length ? ` · 제외: ${excludes.join(', ')}` : ''}`)
line()
line('기기: iOS = iPhone 17 시뮬레이터(iOS 27.0, WKWebView, 화면 없음), Android = Pixel_10a 에뮬레이터(API 37, Android System WebView). 서버: 맥 로컬 origin(대역폭 프로필). 결과는 시뮬레이터 기준이며 실기기 성능과 다를 수 있다.')
line()

function conditionTable(title, filter, cols) {
  const rows = [...byCondition.entries()].filter(([, list]) => filter(list[0]))
  if (!rows.length) return
  line(`## ${title}`)
  line()
  line(`| 조건 | 플랫폼 | 회차 | ${cols.map((c) => c.name).join(' | ')} |`)
  line(`| --- | --- | --- | ${cols.map(() => '---').join(' | ')} |`)
  for (const [cond, list] of rows) {
    line(`| ${cond} | ${list[0].platform} | ${list.length} | ${cols.map((c) => c.value(list)).join(' | ')} |`)
  }
  line()
}

const all = (list, f) => list.flatMap(f)
const manualOf = (list, pred = () => true) => all(list, (a) => a.manual.filter(pred))

conditionTable('Q2 수동 화질 고정 (E2a MMS · E2b swap · E3 hls.js)', (a) => ['E2a', 'E2b', 'E3'].includes(a.exp), [
  { name: '재생 시작', value: (l) => `${l.filter((a) => a.started).length}/${l.length}` },
  { name: '전환 반영(성공/요청)', value: (l) => { const m = manualOf(l); return `${m.filter((x) => x.latencyMs !== null).length}/${m.length}` } },
  { name: '반영 지연 중앙·최대 ms', value: (l) => { const xs = manualOf(l).map((x) => x.latencyMs).filter((x) => x !== null); return `${fmt(median(xs))} · ${fmt(xs.length ? Math.max(...xs) : null)}` } },
  { name: '전환당 끊김 중앙·최대 ms', value: (l) => { const xs = manualOf(l).map((x) => x.stallMs); return `${fmt(median(xs))} · ${fmt(xs.length ? Math.max(...xs) : null)}` } },
  { name: 'smooth 끊김 중앙 ms', value: (l) => fmt(median(manualOf(l, (x) => x.mode === 'smooth').map((x) => x.stallMs))) },
  { name: 'immediate 끊김 중앙 ms', value: (l) => fmt(median(manualOf(l, (x) => x.mode === 'immediate').map((x) => x.stallMs))) },
  { name: '고정 유지', value: (l) => { const m = manualOf(l).filter((x) => x.latencyMs !== null); return `${m.filter((x) => x.held).length}/${m.length}` } },
  { name: '미회복 끊김', value: (l) => String(l.reduce((s, a) => s + a.unrecovered, 0)) },
])

conditionTable('Q1·Q4 자동 화질 (E1 iOS 기본 · E5 사다리 2 vs 4)', (a) => ['E1', 'E5'].includes(a.exp), [
  { name: '끊김 비율 중앙', value: (l) => `${fmt(median(l.map((a) => a.stallRatio * 100)), 1)}%` },
  { name: '끊김 횟수 중앙', value: (l) => fmt(median(l.map((a) => a.stallCount))) },
  { name: '화질 변경 중앙', value: (l) => fmt(median(l.map((a) => a.switches))) },
  { name: '가장 낮은 화질', value: (l) => { const xs = l.map((a) => a.minHeight).filter(Boolean); return xs.length ? `${Math.min(...xs)}p` : '—' } },
  { name: '서버가 준 렌디션', value: (l) => [...new Set(l.flatMap((a) => a.renditions))].sort().join(' ') || '—' },
  { name: '미회복 끊김', value: (l) => String(l.reduce((s, a) => s + a.unrecovered, 0)) },
])

conditionTable('Q3 자막 싱크 (E4, 화질 30초 720p → 60초 자동)', (a) => a.exp === 'E4', [
  { name: '큐 수', value: (l) => String(all(l, (a) => a.cues).length) },
  { name: '어긋남 중앙 ms', value: (l) => fmt(median(all(l, (a) => a.cues))) },
  { name: 'p95 ms', value: (l) => fmt(pct(all(l, (a) => a.cues), 95)) },
  { name: '최대 |ms|', value: (l) => { const xs = all(l, (a) => a.cues).map(Math.abs); return fmt(xs.length ? Math.max(...xs) : null) } },
  { name: '±200ms 밖', value: (l) => { const xs = all(l, (a) => a.cues); return xs.length ? `${fmt((xs.filter((x) => Math.abs(x) > 200).length / xs.length) * 100, 1)}%` : '—' } },
])

// 자막 어긋남 분포(플랫폼·렌더러): 250ms 단위로 끊기는지
line('## 자막 어긋남 분포 (모든 실험의 shown 큐)')
line()
line('| 플랫폼 | 자막 방식 | 큐 수 | 0–50 | 50–100 | 100–150 | 150–200 | 200–250 | 250+ | 음수 |')
line('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
const groups = new Map()
for (const a of analyzed) {
  const key = `${a.platform}|${a.params.subs ?? '?'}`
  if (!groups.has(key)) groups.set(key, [])
  groups.get(key).push(...a.cues)
}
for (const [key, xs] of [...groups.entries()].sort()) {
  const [platform, subs] = key.split('|')
  const bin = (lo, hi) => xs.filter((x) => x >= lo && x < hi).length
  line(`| ${platform} | ${subs} | ${xs.length} | ${bin(0, 50)} | ${bin(50, 100)} | ${bin(100, 150)} | ${bin(150, 200)} | ${bin(200, 250)} | ${xs.filter((x) => x >= 250).length} | ${xs.filter((x) => x < 0).length} |`)
}
line()

line('## 재생이 시작되지 않았거나 오류가 난 회차')
line()
const bad = analyzed.filter((a) => !a.started || a.unrecovered || a.errors.some((e) => !/aborted/i.test(e)))
if (!bad.length) line('없음.')
for (const a of bad) line(`- ${a.run}: 시작 ${a.started ? 'O' : 'X'}, 미회복 ${a.unrecovered}, 오류 ${[...new Set(a.errors)].join(' / ') || '없음'}`)
line()

writeFileSync(new URL('results/p3-report.md', ROOT), out.join('\n'))
console.log(out.join('\n'))
