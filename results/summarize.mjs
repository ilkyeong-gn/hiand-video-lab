// L1 be-stub. results/requests.jsonl(origin 요청 로그)과 beacons.jsonl(클라이언트 비콘)을 run별로 묶어 markdown 표로 낸다.
// 지표 정의는 docs/demo-design.md 6절.
// - 요청은 sid(= 비콘 session = /lab이 master 주소에 붙이는 sid = hls.js CMCD sid)로 세션에 붙인다.
//   sid가 없으면 시각이 정확히 한 세션 구간 안일 때 그 세션에, 아니면 앞뒤 10초 여유 구간이 한 세션과만 겹칠 때 붙인다.
// - 프로필은 서버 로그에 실제로 적용된 값이 먼저다(/admin/profile로 정하면 비콘 params.profile은 none으로 남는다).
// - 끊김: start~end. end가 없으면 세션 마지막 이벤트까지를 끊김으로 넣고 '미회복'으로 표시한다.
// - 렌디션 변경(서버): 세션별로, 중단(aborted)·HEAD·0바이트 요청을 빼고 센다.
// - 받은 MB/분: run의 모든 미디어 바이트 ÷ 시청한 미디어 시간(세션별 최대 mediaTime의 합).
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

/** 같은 출처(보고자)의 값 열에서 바뀐 횟수. 첫 값은 변경이 아니다 */
function changes(values) {
  let n = 0
  for (let i = 1; i < values.length; i++) if (values[i] !== values[i - 1]) n++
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

/** 끊김: [{ ms, recovered }]. end에 durationMs가 없으면 start부터, end가 없으면 세션 마지막 이벤트까지 */
function stallsOf(ev) {
  const out = []
  let open = null
  for (const e of ev) {
    if (e.type !== 'stall') continue
    if (e.phase === 'start') {
      if (open === null) open = e.t
    } else if (e.phase === 'end') {
      const ms = Number.isFinite(e.durationMs) ? e.durationMs : open !== null ? e.t - open : 0
      out.push({ ms, recovered: true })
      open = null
    }
  }
  if (open !== null) out.push({ ms: ev.at(-1).t - open, recovered: false })
  return out
}

function sessionStats(events) {
  const ev = [...events].sort((a, b) => a.t - b.t)
  const first = ev.find((e) => e.type === 'firstFrame')
  const switched = ev.filter((e) => e.type === 'levelSwitched')
  const byVideo = switched.filter((e) => e.reportedBy === 'videoHeight')
  const mediaTimes = ev.map((e) => e.mediaTime).filter(Number.isFinite)
  return {
    params: ev.find((e) => e.type === 'session')?.params,
    firstFrameMs: first?.ms,
    stalls: stallsOf(ev),
    playMs: Math.max(0, ev.at(-1).t - (first?.t ?? ev[0].t)),
    watchedSec: mediaTimes.length ? Math.max(...mediaTimes) : undefined,
    levelChanges: changes((byVideo.length ? byVideo : switched).map((e) => e.height)),
    cueOffsets: ev.filter((e) => e.type === 'cue' && e.phase === 'shown').map((e) => e.offsetMs),
    from: ev[0].t,
    to: ev.at(-1).t,
  }
}

/** sid 없는 요청의 세션: 정확한 구간이 하나면 그것, 없으면 여유 구간이 하나일 때 그것 */
function sessionByTime(sessions, t) {
  const exact = sessions.filter((s) => t >= s.from && t <= s.to)
  if (exact.length) return exact.length === 1 ? exact[0] : undefined
  const near = sessions.filter((s) => t >= s.from - SESSION_SLACK_MS && t <= s.to + SESSION_SLACK_MS)
  return near.length === 1 ? near[0] : undefined
}

/** 렌디션 변경에 넣는 요청: 끝까지 받은 비디오 세그먼트 GET */
const countsForSwitch = (r) =>
  r.method === 'GET' && !r.aborted && r.bytes > 0 && r.status < 300 && r.segment !== undefined && /^\d+p$/.test(r.rendition ?? '')

/** @returns {string} markdown */
export function summarize({ requests, beacons, profiles = {} }) {
  const sessions = []
  for (const [session, events] of groupBy(
    beacons.filter((b) => b.run && b.session && Number.isFinite(b.t)),
    (b) => b.session,
  ))
    sessions.push({ session, run: events[0].run, ...sessionStats(events) })
  const bySid = new Map(sessions.map((s) => [s.session, s]))
  const runs = new Map()
  const runOf = (name) => {
    if (!runs.has(name)) runs.set(name, { sessions: [], requests: [] })
    return runs.get(name)
  }
  for (const s of sessions) runOf(s.run).sessions.push(s)

  let unassigned = 0
  for (const r of requests) {
    const s = r.sid ? bySid.get(r.sid) : sessionByTime(sessions, r.t)
    if (s) runOf(s.run).requests.push({ ...r, session: s.session })
    else if (r.sid) runOf(`(sid ${r.sid})`).requests.push({ ...r, session: r.sid })
    else unassigned++
  }

  const fmt = (v, digits = 0) => (v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(digits))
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
    const applied = [...groupBy(rs, (r) => r.profile)].sort((a, b) => b[1].length - a[1].length)[0]?.[0]
    const profile = applied ?? params?.profile ?? '—'
    const profileText = profiles[profile]?.synthetic ? `${profile} (synthetic)` : profile

    const stalls = ss.flatMap((s) => s.stalls)
    const unrecovered = stalls.filter((s) => !s.recovered).length
    const playMs = ss.reduce((a, s) => a + s.playMs, 0)
    const stallMs = stalls.reduce((a, s) => a + s.ms, 0)
    const offsets = ss.flatMap((s) => s.cueOffsets).filter(Number.isFinite)

    const video = rs.filter(countsForSwitch)
    const serverChanges = [...groupBy(video, (r) => r.session)].reduce(
      (a, [, list]) => a + changes(list.sort((x, y) => x.t - y.t).map((r) => r.rendition)),
      0,
    )
    const bytes = rs.reduce((a, r) => a + (r.bytes ?? 0), 0)
    const watched = ss.map((s) => s.watchedSec).filter(Number.isFinite)
    const watchedMin = watched.reduce((a, s) => a + s, 0) / 60

    rows.push([
      run,
      cond,
      profileText,
      String(ss.length),
      fmt(median(ss.map((s) => s.firstFrameMs).filter(Number.isFinite))),
      ss.length ? `${stalls.length}${unrecovered ? ` (미회복 ${unrecovered})` : ''}` : '—',
      playMs ? `${fmt((stallMs / playMs) * 100, 1)}%` : '—',
      ss.length ? String(ss.reduce((a, s) => a + s.levelChanges, 0)) : '—',
      video.length ? String(serverChanges) : '—',
      fmt(median(offsets)),
      offsets.length ? fmt(Math.max(...offsets.map(Math.abs))) : '—',
      watchedMin > 0 ? fmt(bytes / 1e6 / watchedMin, 1) : '—',
    ])
  }

  const line = (cells) => `| ${cells.join(' | ')} |`
  const out = [line(head), line(head.map(() => '---')), ...rows.map(line)]
  if (!rows.length) out.push(line(['(결과 없음)', ...head.slice(1).map(() => '')]))
  const notes = [
    `비콘 ${beacons.length}줄, 요청 ${requests.length}줄, run ${runs.size}개.`,
    unassigned ? `run을 정하지 못한 요청 ${unassigned}줄은 뺐다(sid 없음, 세션 구간 밖이거나 여러 세션과 겹침).` : '',
    '프로필은 서버 로그의 실제 적용값. 끊김 비율 = 끊긴 시간 합 ÷ 첫 프레임부터 마지막 비콘까지, 미회복 끊김은 세션 끝까지 센다.',
    '화질 변경은 videoHeight 보고를 우선한다. 렌디션 변경은 세션별로, 중단·HEAD·0바이트 요청을 뺀다. 자막 어긋남은 shown 큐만, 최대는 절댓값.',
    '받은 MB/분 = run의 미디어 바이트 ÷ 시청한 미디어 시간(세션별 최대 mediaTime의 합).',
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
