// 시험 도우미: 임시 폴더에 작은 미디어·웹 트리를 만들고, 임의 포트로 origin을 띄운다.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createLabServer } from './server.mjs'

export const MASTER = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="한국어",LANGUAGE="ko",DEFAULT=YES,AUTOSELECT=YES,URI="subs/ko/index.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=3029324,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2",SUBTITLES="subs"
720p/index.m3u8
`

export function makeTree(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'lab-origin-'))
  const ladder = 'media/pattern/ladder-4/fmp4'
  const tree = {
    [`${ladder}/master.m3u8`]: MASTER,
    [`${ladder}/master-720p.m3u8`]:
      '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-INDEPENDENT-SEGMENTS\n#EXT-X-STREAM-INF:BANDWIDTH=3029324,RESOLUTION=1280x720\n720p/index.m3u8?v=1\n',
    [`${ladder}/720p/index.m3u8`]: '#EXTM3U\n#EXT-X-MAP:URI="init_1.mp4"\n#EXTINF:6.000000,\nseg_000.m4s\n#EXT-X-ENDLIST\n',
    [`${ladder}/720p/init_1.mp4`]: Buffer.alloc(800, 1),
    [`${ladder}/720p/seg_000.m4s`]: Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251)),
    'media/pattern/ladder-4/ts/1080p/seg_002.ts': Buffer.alloc(1880, 0x47),
    [`${ladder}/subs/ko/seg_000.vtt`]: 'WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000\n',
    'media/_sources/pattern.mp4': Buffer.alloc(100, 2),
    'media/subtitles/ko.vtt': 'WEBVTT\n\nc00\n00:00:00.000 --> 00:00:01.800\n[00.0] 자막 0\n',
    'web/index.html': '<!doctype html><title>index</title>',
    'web/lab.html': '<!doctype html><title>lab</title>',
    'web/assets/app.js': 'export {}\n',
    ...files,
  }
  for (const [rel, body] of Object.entries(tree)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true })
    writeFileSync(join(dir, rel), body)
  }
  return { dir, ladder: `/${ladder}`, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

export async function startLab(opts = {}) {
  const tree = makeTree(opts.files)
  const lab = createLabServer({
    mediaDir: join(tree.dir, 'media'),
    webDir: join(tree.dir, 'web'),
    resultsDir: join(tree.dir, 'results'),
    ...opts.server,
  })
  const port = await lab.listen(0, '127.0.0.1')
  return {
    lab,
    tree,
    port,
    base: `http://127.0.0.1:${port}`,
    resultsFile: (name) => join(tree.dir, 'results', name),
    lastLine: (name) => JSON.parse(readFileSync(join(tree.dir, 'results', name), 'utf8').trim().split('\n').at(-1)),
    async stop() {
      await lab.close()
      tree.cleanup()
    },
  }
}

/** node:http로 GET하고 청크가 올 때마다 onChunk(바이트, 경과 ms)를 부른다 */
export function stream(url, { headers = {}, onChunk, signal } = {}) {
  return new Promise((resolve, reject) => {
    const started = performance.now()
    const req = request(url, { headers, signal }, (res) => {
      let total = 0
      res.on('data', (c) => {
        total += c.length
        onChunk?.(total, performance.now() - started)
      })
      res.on('end', () => resolve({ status: res.statusCode, total }))
      res.on('error', reject)
    })
    req.on('error', reject)
    req.end()
  })
}

/** 조건에 맞는 요청 로그 한 줄이 쓰일 때까지 기다린다(앞 시험에서 끊은 요청의 줄이 늦게 올 수 있다) */
export const nextRequestLog = (lab, match = () => true) =>
  new Promise((resolve) => {
    const onLine = (line) => {
      if (!match(line)) return
      lab.events.off('request', onLine)
      resolve(line)
    }
    lab.events.on('request', onLine)
  })
