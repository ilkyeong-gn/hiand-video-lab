// L1 be-stub. 사다리 폴더의 렌디션 사이 키프레임 시각과 세그먼트 경계가 같은지 ffprobe로 확인한다(CONTRACT.md 6절 L1).
// 다르면 종료 코드 1. 사용: node fixtures/check-ladder.mjs <사다리 폴더>...
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readMediaPlaylist } from './write-playlists.mjs'

const GOP = 2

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
    .filter(([, flags]) => flags?.includes('K'))
    .map(([t]) => Number(t))
}

let failed = false
for (const dir of process.argv.slice(2)) {
  const names = renditions(dir)
  const ref = { name: names[0], keys: keyframes(join(dir, names[0], 'index.m3u8')) }
  const refSegs = readMediaPlaylist(readFileSync(join(dir, names[0], 'index.m3u8'), 'utf8')).map((s) => s.duration)
  const t0 = ref.keys[0]
  const offGrid = ref.keys.filter((t) => Math.abs(((t - t0) / GOP) % 1) > 1e-3 && Math.abs(((t - t0) / GOP) % 1) < 1 - 1e-3)
  const problems = []
  if (offGrid.length) problems.push(`${ref.name}: ${offGrid.length} keyframes off the ${GOP}s grid (e.g. ${offGrid[0]})`)
  for (const name of names.slice(1)) {
    const keys = keyframes(join(dir, name, 'index.m3u8'))
    const segs = readMediaPlaylist(readFileSync(join(dir, name, 'index.m3u8'), 'utf8')).map((s) => s.duration)
    if (keys.length !== ref.keys.length) problems.push(`${name}: ${keys.length} keyframes vs ${ref.name} ${ref.keys.length}`)
    const diff = keys.findIndex((t, i) => Math.abs(t - ref.keys[i]) > 1e-3)
    if (diff >= 0) problems.push(`${name}: keyframe #${diff} at ${keys[diff]} vs ${ref.name} ${ref.keys[diff]}`)
    if (segs.join() !== refSegs.join()) problems.push(`${name}: segment durations differ from ${ref.name}`)
  }
  const status = problems.length ? 'FAIL' : 'ok'
  console.log(
    `${status} ${dir}: ${names.join(' ')} — ${ref.keys.length} keyframes every ${GOP}s from ${t0}, ` +
      `${refSegs.length} segments (${[...new Set(refSegs)].join('/')}s)`,
  )
  for (const p of problems) console.log(`  ${p}`)
  failed ||= problems.length > 0
}
process.exit(failed ? 1 : 0)
