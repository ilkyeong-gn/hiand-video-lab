// L1 be-stub. 실험용 origin — CloudFront·S3·라운지 API 대역(CONTRACT.md 4절, docs/demo-design.md 4.2).
// 의존성 없는 Node http 서버 하나로 웹(dist/web), 미디어(/media), API, 비콘을 같은 출처에서 서빙한다.
//
//   /, /lab.html, /subs-test.html   dist/web 정적 서빙 (확장자 없는 /lab 도 lab.html)
//   /media/**                       MIME, Range 206, CORS, 대역폭 프로필(토큰 버킷), 요청 로그 results/requests.jsonl
//   GET  /api/contents/:id          contract/content-<id>.json 그대로
//   POST /beacon                    본문 JSON 한 줄(여러 줄도 됨)을 results/beacons.jsonl에 덧붙이고 204
//   GET  /admin/profile?name=…      기본 대역폭 프로필을 바꾸고 시계를 0으로. name 없으면 지금 값
//
// 대역폭 프로필(origin/profiles.json): 미디어 요청의 쿼리 profile= 이 먼저, 없으면 /admin/profile 값(기본 none).
// 프로필 시계와 토큰 버킷은 "링크"마다 하나다. 링크 = 쿼리 sid, 없으면 CMCD sid, 없으면 클라이언트 주소.
// 링크의 프로필이 바뀌거나, 30초 넘게 요청이 없거나, /admin/profile이 다시 불리면 시계가 0부터 다시 간다.
// iOS 기본 플레이어는 하위 재생목록·세그먼트 주소에 쿼리를 붙이지 않으므로, .m3u8을 줄 때
// 받은 쿼리 중 profile·sid만 안의 상대 주소(하위 재생목록, EXT-X-MAP, 세그먼트, EXT-X-MEDIA URI)에 붙여 준다
// (이미 쿼리가 있으면 &). CMCD는 hls.js가 요청마다 따로 붙이므로 옮기지 않는다(계약 보충, 감독자 11/26).
//
// 환경 변수: LAB_PORT(8080), LAB_MEDIA_DIR(media/ → .seed-media/), LAB_RESULTS_DIR(results/),
//            LAB_PROFILE(기본 프로필, none), LAB_PROFILE_TIMESCALE(프로필 구간 길이 배율, 1)
import { EventEmitter, once } from 'node:events'
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const MIME = {
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.m4s': 'video/mp4',
  '.mp4': 'video/mp4',
  '.ts': 'video/mp2t',
  '.vtt': 'text/vtt; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
}

const PROPAGATE = ['profile', 'sid'] // .m3u8 안 상대 주소로 옮겨 붙이는 쿼리
const IDLE_RESET_MS = 30_000
const BURST_SECONDS = 0.02 // 토큰 버킷 크기 = 지금 속도로 20ms 분량
const MAX_PIECE = 64 * 1024
const BEACON_LIMIT = 1024 * 1024

// ── 대역폭 프로필 ───────────────────────────────────────────────────────────

/** profiles.json → { name: { name, description, synthetic, loop, steps: [{ seconds|null, bps }] } } */
export function loadProfiles(file = join(ROOT, 'origin', 'profiles.json')) {
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  const out = {}
  for (const [name, p] of Object.entries(raw)) {
    const steps = p.trace
      ? p.trace.map((mbps) => ({ seconds: p.stepSeconds ?? 1, bps: mbps * 1e6 }))
      : (p.steps ?? []).map((s) => ({ seconds: s.seconds ?? null, bps: s.mbps * 1e6 }))
    out[name] = { name, description: p.description ?? '', synthetic: p.synthetic === true, loop: p.loop === true, steps }
  }
  return out
}

/** 프로필 시작 뒤 elapsed초일 때의 속도(bps). 제한 없음이면 Infinity */
export function rateAt(profile, elapsed) {
  const { steps, loop } = profile
  if (!steps.length) return Infinity
  const cycle = steps.every((s) => s.seconds !== null) ? steps.reduce((a, s) => a + s.seconds, 0) : null
  let t = loop && cycle ? elapsed % cycle : elapsed
  for (const s of steps) {
    if (s.seconds === null || t < s.seconds) return s.bps
    t -= s.seconds
  }
  return steps[steps.length - 1].bps
}

/** 한 클라이언트의 회선. 프로필 시계와 토큰 버킷을 가진다. 같은 링크의 동시 요청은 버킷을 나눠 쓴다 */
class Link {
  constructor(profile, source, timeScale) {
    this.profile = profile
    this.source = source
    this.timeScale = timeScale
    this.t0 = performance.now()
    this.last = this.t0
    this.seen = this.t0
    this.tokens = 0
  }

  bytesPerSecond(now = performance.now()) {
    return rateAt(this.profile, (now - this.t0) / 1000 / this.timeScale) / 8
  }

  pieceSize() {
    const r = this.bytesPerSecond()
    return r === Infinity ? MAX_PIECE : Math.max(1024, Math.min(MAX_PIECE, Math.floor(r * BURST_SECONDS)))
  }

  /** n바이트를 보낼 토큰이 찰 때까지 기다린다 */
  async take(n) {
    for (;;) {
      const now = performance.now()
      const rate = this.bytesPerSecond(now)
      if (rate === Infinity) return
      this.tokens = Math.min(this.tokens + (rate * (now - this.last)) / 1000, Math.max(n, rate * BURST_SECONDS))
      this.last = now
      if (this.tokens >= n) {
        this.tokens -= n
        return
      }
      const wait = rate > 0 ? ((n - this.tokens) / rate) * 1000 : 50
      await delay(Math.min(Math.max(wait, 1), 50))
    }
  }
}

// ── CMCD (CTA-5004) ─────────────────────────────────────────────────────────

/** "br=3000,bl=1200,ot=v,sid=\"abc\",su" → { br: 3000, bl: 1200, ot: 'v', sid: 'abc', su: true } */
export function parseCmcd(text) {
  if (!text) return undefined
  const parts = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"' && text[i - 1] !== '\\') quoted = !quoted
    if (c === ',' && !quoted) {
      parts.push(cur)
      cur = ''
    } else cur += c
  }
  parts.push(cur)
  const out = {}
  for (const part of parts) {
    const eq = part.indexOf('=')
    const key = (eq < 0 ? part : part.slice(0, eq)).trim()
    if (!key) continue
    if (eq < 0) {
      out[key] = true
      continue
    }
    const v = part.slice(eq + 1).trim()
    if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) out[key] = v.slice(1, -1).replace(/\\(["\\])/g, '$1')
    else if (/^-?\d+(\.\d+)?$/.test(v)) out[key] = Number(v)
    else out[key] = v // 토큰(ot=v, sf=h, st=v …)
  }
  return Object.keys(out).length ? out : undefined
}

function cmcdOf(url, headers) {
  const fromHeaders = ['cmcd-request', 'cmcd-object', 'cmcd-status', 'cmcd-session']
    .map((h) => headers[h])
    .filter(Boolean)
    .join(',')
  const q = parseCmcd(url.searchParams.get('CMCD') ?? undefined)
  const h = parseCmcd(fromHeaders || undefined)
  return q || h ? { ...h, ...q } : undefined
}

// ── 재생목록 쿼리 전파 ───────────────────────────────────────────────────────

/** 재생목록 안의 상대 주소(URI 줄, URI="…" 속성)에 쿼리를 붙인다 */
export function propagateQuery(playlist, query) {
  if (!query) return playlist
  const add = (uri) => (/^[a-z][a-z0-9+.-]*:/i.test(uri) ? uri : `${uri}${uri.includes('?') ? '&' : '?'}${query}`)
  return playlist
    .split('\n')
    .map((line) => {
      const l = line.trim()
      if (!l) return line
      if (!l.startsWith('#')) return add(l)
      return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${add(u)}"`)
    })
    .join('\n')
}

// ── 경로 도우미 ─────────────────────────────────────────────────────────────

function inside(base, urlPath) {
  let rel
  try {
    rel = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  if (rel.includes('\0')) return null
  const file = resolve(base, `.${rel.startsWith('/') ? rel : `/${rel}`}`)
  return file === base || file.startsWith(base + sep) ? file : null
}

const isFile = (f) => f && existsSync(f) && statSync(f).isFile()

/** drain이나 close 중 먼저 오는 것을 기다리고, 남은 리스너는 떼어 낸다 */
async function drainedOrClosed(res) {
  const ac = new AbortController()
  try {
    await Promise.race([once(res, 'drain', { signal: ac.signal }), once(res, 'close', { signal: ac.signal })])
  } finally {
    ac.abort()
  }
}

/** /media/pattern/ladder-4/fmp4/720p/seg_003.m4s → { rendition: '720p', segment: 3 } */
export function describeMediaPath(path) {
  const out = {}
  const r = path.match(/\/(\d{3,4}p)\//) ?? path.match(/\/master-(\d{3,4}p)\.m3u8$/)
  const s = path.match(/\/subs\/([^/]+)\//)
  if (r) out.rendition = r[1]
  else if (s) out.rendition = `subs/${s[1]}`
  const seg = path.match(/\/seg_(\d+)\.(m4s|ts|vtt|aac|mp4)$/)
  if (seg) out.segment = Number(seg[1])
  return out
}

/** "bytes=a-b" → { start, end } | null(범위 없음) | 'invalid' */
function parseRange(header, size) {
  if (!header) return null
  const m = header.match(/^bytes=(\d*)-(\d*)/)
  if (!m || (m[1] === '' && m[2] === '')) return 'invalid'
  let start
  let end
  if (m[1] === '') {
    start = Math.max(0, size - Number(m[2]))
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  }
  return start > end || start >= size ? 'invalid' : { start, end }
}

// ── 서버 ────────────────────────────────────────────────────────────────────

export function defaultMediaDir() {
  if (process.env.LAB_MEDIA_DIR) return resolve(ROOT, process.env.LAB_MEDIA_DIR)
  return existsSync(join(ROOT, 'media')) ? join(ROOT, 'media') : join(ROOT, '.seed-media')
}

/**
 * @param {object} [opts]
 * @param {string} [opts.mediaDir] @param {string} [opts.webDir] @param {string} [opts.contractDir]
 * @param {string} [opts.resultsDir] @param {string} [opts.profilesFile]
 * @param {string} [opts.defaultProfile] @param {number} [opts.timeScale] 프로필 구간 길이 배율(시험에서 짧게)
 */
export function createLabServer(opts = {}) {
  const cfg = {
    mediaDir: resolve(opts.mediaDir ?? defaultMediaDir()),
    webDir: resolve(opts.webDir ?? join(ROOT, 'dist', 'web')),
    contractDir: resolve(opts.contractDir ?? join(ROOT, 'contract')),
    resultsDir: resolve(opts.resultsDir ?? process.env.LAB_RESULTS_DIR ?? join(ROOT, 'results')),
    timeScale: opts.timeScale ?? Number(process.env.LAB_PROFILE_TIMESCALE ?? 1),
  }
  const profiles = loadProfiles(opts.profilesFile)
  const initial = opts.defaultProfile ?? process.env.LAB_PROFILE ?? 'none'
  if (!profiles[initial]) throw new Error(`unknown profile ${initial}`)
  const state = { profile: initial, since: Date.now(), sinceMono: performance.now(), links: new Map() }
  const events = new EventEmitter()
  const inflight = new Set() // 닫을 때 로그 한 줄까지 다 쓰고 끝내려고 센다
  mkdirSync(cfg.resultsDir, { recursive: true })
  const requestLog = join(cfg.resultsDir, 'requests.jsonl')
  const beaconLog = join(cfg.resultsDir, 'beacons.jsonl')
  const appendLines = (file, text) => {
    try {
      appendFileSync(file, text)
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
      mkdirSync(cfg.resultsDir, { recursive: true }) // 실험 중에 results/를 지웠을 때
      appendFileSync(file, text)
    }
  }

  function linkFor(key, profileName, source) {
    const now = performance.now()
    let link = state.links.get(key)
    const stale =
      !link ||
      link.profile.name !== profileName ||
      now - link.seen > IDLE_RESET_MS ||
      (source === 'admin' && link.t0 < state.sinceMono)
    if (stale) {
      link = new Link(profiles[profileName], source, cfg.timeScale)
      state.links.set(key, link)
    }
    link.seen = now
    return link
  }

  function send(res, status, body, type = MIME['.json']) {
    const buf = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
    res.writeHead(status, { 'Content-Type': type, 'Content-Length': buf.length })
    res.end(buf)
  }

  /** 본문을 (필요하면 토큰 버킷으로 늦추며) 보낸다. 보낸 바이트를 counter.bytes에 센다 */
  async function writeBody(req, res, source, link, counter) {
    const chunks = Buffer.isBuffer(source) ? [source] : source
    const gone = () => res.destroyed || res.writableEnded
    for await (const chunk of chunks) {
      for (let off = 0; off < chunk.length; ) {
        if (gone()) return
        const piece = chunk.subarray(off, off + (link ? link.pieceSize() : chunk.length))
        if (link) await link.take(piece.length)
        if (gone()) return
        counter.bytes += piece.length
        off += piece.length
        if (!res.write(piece)) await drainedOrClosed(res)
      }
    }
    if (!gone()) res.end()
  }

  function serveMedia(req, res, url, entry) {
    const file = inside(cfg.mediaDir, url.pathname.slice('/media'.length))
    Object.assign(entry, describeMediaPath(url.pathname))
    const cmcd = cmcdOf(url, req.headers)
    const sid = url.searchParams.get('sid') ?? (typeof cmcd?.sid === 'string' ? cmcd.sid : undefined)
    if (sid) entry.sid = sid
    if (cmcd) entry.cmcd = cmcd
    const asked = url.searchParams.get('profile')
    if (asked && !profiles[asked]) return send(res, 400, { error: 'UNKNOWN_PROFILE', profiles: Object.keys(profiles) })
    entry.profile = asked ?? state.profile
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'METHOD_NOT_ALLOWED' })
    if (!isFile(file)) return send(res, 404, 'not found', 'text/plain; charset=utf-8')

    const ext = extname(file)
    let body
    let size
    if (ext === '.m3u8') {
      const q = new URLSearchParams()
      for (const key of PROPAGATE) if (url.searchParams.has(key)) q.set(key, url.searchParams.get(key))
      body = Buffer.from(propagateQuery(readFileSync(file, 'utf8'), q.toString()))
      size = body.length
    } else size = statSync(file).size

    res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream')
    res.setHeader('Accept-Ranges', 'bytes')
    const range = parseRange(req.headers.range, size)
    if (range === 'invalid') {
      res.setHeader('Content-Range', `bytes */${size}`)
      return send(res, 416, { error: 'RANGE_NOT_SATISFIABLE' })
    }
    const start = range?.start ?? 0
    const end = range?.end ?? size - 1
    if (range) {
      res.statusCode = 206
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
    }
    res.setHeader('Content-Length', size === 0 ? 0 : end - start + 1)
    if (req.method === 'HEAD' || size === 0) return res.end()

    const link = profiles[entry.profile].steps.length
      ? linkFor(sid ?? req.socket.remoteAddress ?? '?', entry.profile, asked ? 'query' : 'admin')
      : null
    const source = body ? body.subarray(start, end + 1) : createReadStream(file, { start, end })
    writeBody(req, res, source, link, entry.counter).catch((err) => {
      console.error(`media ${url.pathname}: ${err.message}`)
      res.destroy()
    })
  }

  function serveApi(req, res, id) {
    const file = join(cfg.contractDir, `content-${id}.json`)
    if (!isFile(file)) return send(res, 404, { error: 'NOT_FOUND' })
    const buf = readFileSync(file)
    res.writeHead(200, { 'Content-Type': MIME['.json'], 'Content-Length': buf.length })
    res.end(req.method === 'HEAD' ? undefined : buf)
  }

  function serveBeacon(req, res) {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > BEACON_LIMIT) {
        send(res, 413, { error: 'TOO_LARGE' })
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => {
      if (res.writableEnded) return
      const lines = Buffer.concat(chunks).toString('utf8').split('\n').map((l) => l.trim()).filter(Boolean)
      let items
      try {
        items = lines.map((l) => JSON.parse(l))
      } catch {
        return send(res, 400, { error: 'INVALID_JSON' })
      }
      if (!items.length || items.some((e) => e === null || typeof e !== 'object' || Array.isArray(e)))
        return send(res, 400, { error: 'EXPECTED_JSON_OBJECT' })
      appendLines(beaconLog, items.map((e) => `${JSON.stringify(e)}\n`).join(''))
      res.writeHead(204)
      res.end()
      events.emit('beacon', items)
    })
  }

  function serveAdmin(res, url) {
    const name = url.searchParams.get('name')
    if (name !== null) {
      if (!profiles[name]) return send(res, 400, { error: 'UNKNOWN_PROFILE', profiles: Object.keys(profiles) })
      state.profile = name
      state.since = Date.now()
      state.sinceMono = performance.now()
      state.links.clear()
      console.log(`profile → ${name}${profiles[name].synthetic ? ' (synthetic)' : ''}`)
    }
    const p = profiles[state.profile]
    send(res, 200, {
      profile: p.name,
      since: state.since,
      description: p.description,
      synthetic: p.synthetic,
      profiles: Object.keys(profiles),
    })
  }

  function serveWeb(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'METHOD_NOT_ALLOWED' })
    let file = inside(cfg.webDir, url.pathname === '/' ? '/index.html' : url.pathname)
    if (file && !isFile(file) && !extname(file)) file = `${file}.html`
    if (!isFile(file)) {
      const hint = existsSync(cfg.webDir) ? '' : ` (${cfg.webDir} 없음 — pnpm build)`
      return send(res, 404, `not found${hint}`, 'text/plain; charset=utf-8')
    }
    const size = statSync(file).size
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Content-Length': size })
    if (req.method === 'HEAD') return res.end()
    createReadStream(file).pipe(res)
  }

  const server = createServer((req, res) => {
    const t = Date.now()
    const started = performance.now()
    const url = new URL(req.url ?? '/', 'http://origin.local')
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges')
    res.setHeader('Timing-Allow-Origin', '*')
    res.setHeader('Cache-Control', 'no-store')

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
        'Access-Control-Allow-Headers':
          req.headers['access-control-request-headers'] ?? 'Range, Content-Type, CMCD-Request, CMCD-Object, CMCD-Status, CMCD-Session',
        'Access-Control-Max-Age': '600',
      })
      return res.end()
    }

    if (url.pathname.startsWith('/media/')) {
      const entry = { counter: { bytes: 0 } }
      inflight.add(res)
      res.on('close', () => {
        inflight.delete(res)
        const line = {
          t,
          method: req.method,
          path: url.pathname,
          status: res.statusCode,
          bytes: entry.counter.bytes,
          ms: Math.round(performance.now() - started),
          ...(req.headers.range ? { range: req.headers.range } : {}),
          ...(entry.rendition ? { rendition: entry.rendition } : {}),
          ...(entry.segment !== undefined ? { segment: entry.segment } : {}),
          ...(entry.sid ? { sid: entry.sid } : {}),
          ...(entry.cmcd ? { cmcd: entry.cmcd } : {}),
          profile: entry.profile ?? state.profile,
        }
        appendLines(requestLog, `${JSON.stringify(line)}\n`)
        events.emit('request', line)
      })
      return serveMedia(req, res, url, entry)
    }

    const api = url.pathname.match(/^\/api\/contents\/([a-z0-9-]+)$/)
    if (api) return req.method === 'GET' || req.method === 'HEAD' ? serveApi(req, res, api[1]) : send(res, 405, { error: 'METHOD_NOT_ALLOWED' })
    if (url.pathname === '/beacon') return req.method === 'POST' ? serveBeacon(req, res) : send(res, 405, { error: 'METHOD_NOT_ALLOWED' })
    if (url.pathname === '/admin/profile') return serveAdmin(res, url)
    return serveWeb(req, res, url)
  })

  return {
    server,
    events,
    state,
    profiles,
    config: cfg,
    async listen(port = Number(process.env.LAB_PORT ?? 8080), host = '0.0.0.0') {
      server.listen(port, host)
      await once(server, 'listening')
      return server.address().port
    },
    async close() {
      const pending = [...inflight].map((res) => once(res, 'close'))
      server.closeAllConnections()
      await Promise.all(pending)
      await new Promise((r) => server.close(r))
    },
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lab = createLabServer()
  const port = await lab.listen()
  console.log(`Listening on http://0.0.0.0:${port}`)
  for (const addrs of Object.values(networkInterfaces()))
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`  LAN  http://${a.address}:${port}/`)
  const { mediaDir, webDir, resultsDir, timeScale } = lab.config
  console.log(`  media ${mediaDir}\n  web   ${webDir}${existsSync(webDir) ? '' : ' (없음 — pnpm build)'}\n  logs  ${resultsDir}`)
  console.log(`  profile ${lab.state.profile}${timeScale !== 1 ? ` (timeScale ${timeScale})` : ''}`)
  for (const sig of ['SIGINT', 'SIGTERM'])
    process.on(sig, () => {
      lab.close().then(() => process.exit(0))
    })
}
