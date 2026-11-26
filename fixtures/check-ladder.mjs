// L1 be-stub. 사다리 폴더의 렌디션 사이 키프레임 시각과 세그먼트 경계가 같은지 ffprobe로 확인한다(CONTRACT.md 6절 L1).
// 렌디션마다 키프레임이 첫 키프레임부터 2초 격자의 모든 칸에(재생목록 길이 끝까지) 하나씩 있어야 하고, 빈 목록은 실패다.
// 다르면 종료 코드 1. 사용: node fixtures/check-ladder.mjs <사다리 폴더>...
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readMediaPlaylist } from './write-playlists.mjs'

export const GOP = 2
const EPS = 1e-3

/** 키프레임 시각 목록이 t0부터 gop 격자의 모든 칸에 하나씩 있는지. 문제 목록(비면 통과) */
export function gridProblems(keys, gop = GOP, duration) {
  if (!keys.length) return ['no keyframes']
  const t0 = keys[0]
  const problems = []
  const want = duration ? Math.ceil(duration / gop - EPS) : Math.round((keys.at(-1) - t0) / gop) + 1
  if (keys.length !== want) problems.push(`${keys.length} keyframes, want ${want} (every ${gop}s${duration ? ` over ${duration}s` : ''})`)
  const bad = keys.findIndex((t, i) => Math.abs(t - (t0 + i * gop)) > EPS)
  if (bad >= 0) problems.push(`keyframe #${bad} at ${keys[bad]}, want ${(t0 + bad * gop).toFixed(6)}`)
  return problems
}

function renditions(dir) {
  return readFileSync(join(dir, 'master.m3u8'), 'utf8')
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((uri) => uri.split('/')[0])
}

function keyframes(playlist) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', playlist],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  )
  return out
    .split('\n')
    .map((l) => l.split(','))
    .filter(([t, flags]) => t && flags?.includes('K'))
    .map(([t]) => Number(t))
}

export function checkLadder(dir) {
  const names = renditions(dir)
  const problems = []
  if (!names.length) return { names, problems: ['no renditions in master.m3u8'], keys: [], segs: [] }
  let ref
  for (const name of names) {
    const playlist = join(dir, name, 'index.m3u8')
    const segs = readMediaPlaylist(readFileSync(playlist, 'utf8')).map((s) => s.duration)
    const keys = keyframes(playlist)
    const duration = segs.reduce((a, s) => a + s, 0)
    for (const p of gridProblems(keys, GOP, duration)) problems.push(`${name}: ${p}`)
    if (!ref) {
      ref = { name, keys, segs }
      continue
    }
    if (keys.length !== ref.keys.length) problems.push(`${name}: ${keys.length} keyframes vs ${ref.name} ${ref.keys.length}`)
    const diff = keys.findIndex((t, i) => Math.abs(t - ref.keys[i]) > EPS)
    if (diff >= 0) problems.push(`${name}: keyframe #${diff} at ${keys[diff]} vs ${ref.name} ${ref.keys[diff]}`)
    if (segs.join() !== ref.segs.join()) problems.push(`${name}: segment durations differ from ${ref.name}`)
  }
  return { names, problems, keys: ref.keys, segs: ref.segs }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let failed = false
  for (const dir of process.argv.slice(2)) {
    const { names, problems, keys, segs } = checkLadder(dir)
    console.log(
      `${problems.length ? 'FAIL' : 'ok'} ${dir}: ${names.join(' ')} — ${keys.length} keyframes every ${GOP}s from ${keys[0]}, ` +
        `${segs.length} segments (${[...new Set(segs)].join('/')}s)`,
    )
    for (const p of problems) console.log(`  ${p}`)
    failed ||= problems.length > 0
  }
  process.exit(failed ? 1 : 0)
}
