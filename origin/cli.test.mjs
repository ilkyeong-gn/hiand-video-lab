// `node origin/server.mjs`를 그대로 띄워 본다: "Listening on http://0.0.0.0:<port>" 출력(감독자가 hc wait --output으로 기다린다),
// SIGTERM으로 끝남. media/가 있으면(pnpm fixtures 뒤) 실제 사다리를 origin 너머로 ffprobe가 읽는지도 본다.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const ROOT = join(fileURLToPath(import.meta.url), '..', '..')
const REAL = join(ROOT, 'media', 'pattern', 'ladder-4')
const results = mkdtempSync(join(tmpdir(), 'lab-cli-'))
let child
let base

before(async () => {
  child = spawn(process.execPath, [join(ROOT, 'origin', 'server.mjs')], {
    env: { ...process.env, LAB_PORT: '0', LAB_RESULTS_DIR: results },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let out = ''
  child.stdout.setEncoding('utf8')
  const port = await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => {
      out += d
      const m = out.match(/^Listening on http:\/\/0\.0\.0\.0:(\d+)$/m)
      if (m) resolve(Number(m[1]))
    })
    child.once('exit', (code) => reject(new Error(`server exited ${code}: ${out}`)))
  })
  base = `http://127.0.0.1:${port}`
})

after(async () => {
  if (child.exitCode === null) {
    child.kill('SIGTERM')
    await once(child, 'exit')
  }
  rmSync(results, { recursive: true, force: true })
})

test('CLI가 Listening 줄을 내고 API에 답한다', async () => {
  const res = await fetch(`${base}/api/contents/demo`)
  assert.equal(res.status, 200)
  assert.equal((await res.json()).content.playbackType, 'HLS')
})

test('실제 픽스처: master-subs.m3u8?profile=none을 origin 너머로 ffprobe가 읽는다', { skip: !existsSync(REAL) && 'pnpm fixtures 전' }, async () => {
  for (const fmt of ['fmp4', 'ts']) {
    const url = `${base}/media/pattern/ladder-4/${fmt}/master-subs.m3u8?profile=none&sid=cli-${fmt}`
    const { stdout } = await promisify(execFile)(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,height', '-of', 'csv=p=0', url],
      { timeout: 60_000 },
    )
    const streams = stdout.trim().split('\n')
    for (const h of [1080, 720, 480, 360]) assert.ok(streams.includes(`h264,video,${h}`), `${fmt}: ${h}p in ${streams}`)
    assert.ok(streams.some((s) => s.startsWith('aac,audio')), `${fmt}: audio`)
    assert.ok(streams.some((s) => s.startsWith('webvtt,subtitle')), `${fmt}: subtitles`)
  }
  const log = readFileSync(join(results, 'requests.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  const subs = log.filter((l) => l.sid === 'cli-ts' && l.rendition?.startsWith('subs/'))
  assert.equal(subs.length, 6, 'six subtitle playlists requested with propagated sid')
  assert.ok(subs.every((l) => l.profile === 'none'))
  assert.ok(log.filter((l) => l.sid === 'cli-fmp4' && /\/init_\d\.mp4$/.test(l.path)).length >= 4, 'fmp4 init via EXT-X-MAP')

  // ffprobe는 자막 세그먼트까지는 받지 않으므로 직접 따라간다
  const ladder = `${base}/media/pattern/ladder-4/ts`
  const playlist = await (await fetch(`${ladder}/subs/ko/index.m3u8?profile=none`)).text()
  const first = playlist.split('\n').find((l) => l && !l.startsWith('#'))
  assert.equal(first, 'seg_000.vtt?profile=none')
  const vtt = await fetch(`${ladder}/subs/ko/${first}`)
  assert.equal(vtt.headers.get('content-type'), 'text/vtt; charset=utf-8')
  assert.match(await vtt.text(), /^WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:\d+,LOCAL:00:00:00\.000\n\nc00\n00:00:00\.000 --> 00:00:01\.800\n\[00\.0\] /)
})

test('SIGTERM으로 0 종료', async () => {
  child.kill('SIGTERM')
  const [code] = await once(child, 'exit')
  assert.equal(code, 0)
})
