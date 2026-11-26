// 감독자 소유. 레인은 고치지 않는다(바꿀 일이 있으면 감독자에게 질문).
// dev/preview 서버에 /media, /api/contents/:id, /beacon 을 붙여 L1(origin) 없이도 L2·L3가 시험할 수 있게 한다.
// 실제 기기 실험은 L1의 origin/server.mjs(포트 8080)가 같은 경로를 서빙한다.
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

const ROOT = dirname(fileURLToPath(import.meta.url))
const MEDIA_DIR = resolve(
  ROOT,
  process.env.LAB_MEDIA_DIR ?? (existsSync(join(ROOT, 'media')) ? 'media' : '.seed-media'),
)

const MIME: Record<string, string> = {
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.m4s': 'video/mp4',
  '.mp4': 'video/mp4',
  '.ts': 'video/mp2t',
  '.vtt': 'text/vtt; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
}

function serveMedia(req: IncomingMessage, res: ServerResponse, urlPath: string) {
  const rel = normalize(decodeURIComponent(urlPath.replace(/^\/media\//, '')))
  const file = join(MEDIA_DIR, rel)
  if (!file.startsWith(MEDIA_DIR) || !existsSync(file) || statSync(file).isDirectory()) {
    res.statusCode = 404
    res.end('not found')
    return
  }
  const size = statSync(file).size
  res.setHeader('Content-Type', MIME[extname(file)] ?? 'application/octet-stream')
  res.setHeader('Accept-Ranges', 'bytes')
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Cache-Control', 'no-store')
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/)
  if (range) {
    const start = range[1] ? Number(range[1]) : 0
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
    res.statusCode = 206
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
    res.setHeader('Content-Length', end - start + 1)
    createReadStream(file, { start, end }).pipe(res)
    return
  }
  res.setHeader('Content-Length', size)
  createReadStream(file).pipe(res)
}

function labDevMiddleware(req: IncomingMessage, res: ServerResponse, next: () => void) {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (url.pathname.startsWith('/media/')) return serveMedia(req, res, url.pathname)

  const api = url.pathname.match(/^\/api\/contents\/([a-z0-9-]+)$/)
  if (api) {
    const file = join(ROOT, 'contract', `content-${api[1]}.json`)
    if (!existsSync(file)) {
      res.statusCode = 404
      res.end('{"error":"NOT_FOUND"}')
      return
    }
    res.setHeader('Content-Type', MIME['.json']!)
    res.end(readFileSync(file))
    return
  }

  if (url.pathname === '/beacon' && req.method === 'POST') {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      mkdirSync(join(ROOT, 'results'), { recursive: true })
      appendFileSync(join(ROOT, 'results', 'beacons-dev.jsonl'), `${body.trim()}\n`)
      res.statusCode = 204
      res.end()
    })
    return
  }
  next()
}

const labDevServer = (): Plugin => ({
  name: 'lab-dev-server',
  configureServer: (server) => void server.middlewares.use(labDevMiddleware),
  configurePreviewServer: (server) => void server.middlewares.use(labDevMiddleware),
})

export default defineConfig({
  root: join(ROOT, 'web'),
  plugins: [labDevServer()],
  server: { host: true, port: Number(process.env.LAB_PORT ?? 5173) },
  preview: { host: true, port: Number(process.env.LAB_PORT ?? 4173) },
  build: {
    outDir: join(ROOT, 'dist', 'web'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: join(ROOT, 'web', 'index.html'),
        lab: join(ROOT, 'web', 'lab.html'),
        'subs-test': join(ROOT, 'web', 'subs-test.html'),
        auto: join(ROOT, 'web', 'auto.html'),
        seq: join(ROOT, 'web', 'seq.html'),
        'i18n-test': join(ROOT, 'web', 'i18n-test.html'),
      },
    },
  },
  test: {
    root: ROOT,
    environment: 'jsdom',
    include: ['web/**/*.test.ts'],
  },
})
