// L1 be-stub. results/requests.jsonl(origin 요청 로그)과 beacons.jsonl(클라이언트 비콘)을 run별로 묶어 markdown 표로 낸다.
// 지표 정의는 docs/demo-design.md 6절. 요청은 sid(= 비콘 session = hls.js CMCD sid)로 run에 붙인다.
// sid가 없는 요청(iOS 기본 플레이어 등)은 시각이 한 run의 세션 구간에만 들어가면 그 run에 붙인다.
// 사용: node results/summarize.mjs [--requests 파일] [--beacons 파일] [--profiles origin/profiles.json]
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SESSION_SLACK_MS = 10_000 // 세션 구간 앞뒤 여유(첫 요청은 첫 비콘보다 먼저 온다)

export function readJsonl(file) {
  if (!existsSync(file)) return { rows: [], bad: 0 }
  let bad = 0
  const rows = []
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try {
      rows.push(JSON.parse(line))
    } catch {
      bad++
    }
  }
  return { rows, bad }
}

const median = (xs) => {
  if (!xs.length) return undefined
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** 같은 출처(보고자)의 높이 열에서 바뀐 횟수. 첫 값은 변경이 아니다 */
function changes(heights) {
  let n = 0
  for (let i = 1; i < heights.length; i++) if (heights[i] !== heights[i - 1]) n++
  return n
}

function groupBy(rows, key) {
  const m = new Map()
  for (const r of rows) {
    const k = key(r)
    if (!m.has(k)) m.set(k, [])
    m.get(k).push(r)
  }
  return m
}

function sessionStats(events) {
  const ev = [...events].sort((a, b) => a.t - b.t)
  const first = ev.find((e) => e.type === 'firstFrame')
  const stalls = ev.filter((e) => e.type === 'stall')
  const starts = stalls.filter((e) => e.phase === 'start').length
  const ends = stalls.filter((e) => e.phase === 'end')
  const switched = ev.filter((e) => e.type === 'levelSwitched')
  const byVideo = switched.filter((e) => e.reportedBy === 'videoHeight')
  const playFrom = first?.t ?? ev[0].t
  return {
    params: ev.find((e) => e.type === 'session')?.params,
    firstFrameMs: first?.ms,
    stallCount: Math.max(starts, ends.length),
    stallMs: ends.reduce((a, e) => a + (e.durationMs ?? 0), 0),
    playMs: Math.max(0, ev.at(-1).t - playFrom),
    levelChanges: changes((byVideo.length ? byVideo : switched).map((e) => e.height)),
    cueOffsets: ev.filter((e) => e.type === 'cue' && e.phase === 'shown').map((e) => e.offsetMs),
    from: ev[0].t,
    to: ev.at(-1).t,
  }
}

/** @returns {string} markdown */
export function summarize({ requests, beacons, profiles = {} }) {
  const sessions = groupBy(beacons.filter((b) => b.run && b.session && Number.isFinite(b.t)), (b) => b.session)
  const runOfSession = new Map()
  const runs = new Map()
  for (const [session, events] of sessions) {
    const run = events[0].run
    runOfSession.set(session, run)
    if (!runs.has(run)) runs.set(run, { sessions: [], requests: [] })
    runs.get(run).sessions.push({ session, ...sessionStats(events) })
  }

  let unassigned = 0
  for (const r of requests) {
    let run = r.sid ? runOfSession.get(r.sid) : undefined
    if (!run && !r.sid) {
      const hits = [...runs].filter(([, v]) =>
        v.sessions.some((s) => r.t >= s.from - SESSION_SLACK_MS && r.t <= s.to + SESSION_SLACK_MS),
      )
      if (hits.length === 1) run = hits[0][0]
    }
    if (!run) run = r.sid ? `(sid ${r.sid})` : null
    if (!run) {
      unassigned++
      continue
    }
    if (!runs.has(run)) runs.set(run, { sessions: [], requests: [] })
    runs.get(run).requests.push(r)
  }

  const fmt = (v, digits = 0) => (v === undefined || Number.isNaN(v) ? '—' : v.toFixed(digits))
  const head = [
    'run',
    '조건',
    '프로필',
    '세션',
    '첫 프레임 ms',
    '끊김 횟수',
    '끊김 비율',
    '화질 변경(비콘)',
    '렌디션 변경(서버)',
    '자막 어긋남 중앙값 ms',
    '자막 어긋남 최대 ms',
    '받은 MB/분',
  ]
  const rows = []
  for (const [run, { sessions: ss, requests: rs }] of [...runs].sort(([a], [b]) => a.localeCompare(b))) {
    const params = ss.find((s) => s.params)?.params
    const cond = params ? `${params.engine} L${params.ladder} ${params.segments} subs=${params.subs}` : '—'
    const counts = groupBy(rs, (r) => r.profile)
    const profile =
      params?.profile ?? [...counts].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? '—'
    const profileText = profiles[profile]?.synthetic ? `${profile} (synthetic)` : profile

    const playMs = ss.reduce((a, s) => a + s.playMs, 0)
    const stallMs = ss.reduce((a, s) => a + s.stallMs, 0)
    const offsets = ss.flatMap((s) => s.cueOffsets).filter(Number.isFinite)

    const video = rs.filter((r) => /^\d+p$/.test(r.rendition ?? '') && r.segment !== undefined && r.status < 300)
    const serverChanges = [...groupBy(video, (r) => r.sid ?? '')].reduce(
      (a, [, list]) => a + changes(list.sort((x, y) => x.t - y.t).map((r) => r.rendition)),
      0,
    )
    const bytes = rs.reduce((a, r) => a + (r.bytes ?? 0), 0)
    const spanMs = rs.length ? Math.max(...rs.map((r) => r.t + (r.ms ?? 0))) - Math.min(...rs.map((r) => r.t)) : 0

    rows.push([
      run,
      cond,
      profileText,
      String(ss.length),
      fmt(median(ss.map((s) => s.firstFrameMs).filter(Number.isFinite))),
      ss.length ? String(ss.reduce((a, s) => a + s.stallCount, 0)) : '—',
      playMs ? `${fmt((stallMs / playMs) * 100, 1)}%` : '—',
      ss.length ? String(ss.reduce((a, s) => a + s.levelChanges, 0)) : '—',
      video.length ? String(serverChanges) : '—',
      fmt(median(offsets)),
      offsets.length ? fmt(Math.max(...offsets.map(Math.abs))) : '—',
      spanMs > 0 ? fmt(bytes / 1e6 / (spanMs / 60_000), 1) : '—',
    ])
  }

  const line = (cells) => `| ${cells.join(' | ')} |`
  const out = [line(head), line(head.map(() => '---')), ...rows.map(line)]
  if (!rows.length) out.push(line(['(결과 없음)', ...head.slice(1).map(() => '')]))
  const notes = [
    `비콘 ${beacons.length}줄, 요청 ${requests.length}줄, run ${runs.size}개.`,
    unassigned ? `run을 정하지 못한 요청 ${unassigned}줄은 뺐다(sid 없음, 세션 구간 밖이거나 여러 run과 겹침).` : '',
    '끊김 비율 = 끊긴 시간 합 ÷ 첫 프레임부터 마지막 비콘까지. 화질 변경은 videoHeight 보고를 우선한다. 자막 어긋남 최대는 절댓값.',
  ].filter(Boolean)
  return `${out.join('\n')}\n\n${notes.join('\n')}\n`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`)
    return i > 0 ? resolve(process.argv[i + 1]) : fallback
  }
  const requests = readJsonl(arg('requests', join(ROOT, 'results', 'requests.jsonl')))
  const beacons = readJsonl(arg('beacons', join(ROOT, 'results', 'beacons.jsonl')))
  const profilesFile = arg('profiles', join(ROOT, 'origin', 'profiles.json'))
  const profiles = existsSync(profilesFile) ? JSON.parse(readFileSync(profilesFile, 'utf8')) : {}
  process.stdout.write(summarize({ requests: requests.rows, beacons: beacons.rows, profiles }))
  if (requests.bad || beacons.bad)
    process.stderr.write(`JSON이 아닌 줄을 건너뜀: requests ${requests.bad}, beacons ${beacons.bad}\n`)
}
