// L1 be-stub. 실험용 origin — CloudFront·S3·라운지 API 대역(CONTRACT.md 4절, docs/demo-design.md 4.2).
// 의존성 없는 Node http 서버 하나로 웹(dist/web), 미디어(/media), API, 비콘을 같은 출처에서 서빙한다.
//
//   /, /lab.html, /subs-test.html   dist/web 정적 서빙 (확장자 없는 /lab 도 lab.html)
//   /media/**                       MIME, Range 206, CORS, 대역폭 프로필(토큰 버킷), 요청 로그 results/requests.jsonl
//   GET  /api/contents/:id          contract/content-<id>.json 그대로
//   POST /beacon                    본문 JSON 한 줄(여러 줄도 됨)을 results/beacons.jsonl에 덧붙이고 204
//   GET  /admin/profile?name=…      기본 대역폭 프로필을 바꾸고 모든 시계를 0으로. name 없으면 지금 값
//
// 대역폭 프로필(origin/profiles.json): 미디어 요청의 쿼리 profile= 이 먼저, 없으면 /admin/profile 값(기본 none).
// 프로필 시계와 토큰 버킷은 "링크"마다 하나다(CONTRACT.md 7절).
//   - sid가 있으면(쿼리 sid, 없으면 CMCD sid) 링크는 sid로만 나눈다. 시계는 그 sid의 첫 요청에서 시작해
//     세션 내내 이어진다(쉬는 시간이 길어도 0으로 돌아가지 않는다).
//   - sid가 없으면 클라이언트 주소로 묶고, 30초 넘게 요청·전송이 없으면 시계가 0부터 다시 간다.
//   - 프로필이 바뀌면, profile=none 요청이 오면(링크를 지운다), /admin/profile이 불리면 시계가 0부터 다시 간다.
// 토큰 버킷은 프로필 속도를 구간 경계에서 나눠 적분해 채우고, 기다리는 요청은 도착 순서(FIFO)로 내보낸다.
// 클라이언트가 끊으면 기다리던 토큰 요청을 취소해 회선을 잠식하지 않는다.
//
// iOS 기본 플레이어는 하위 재생목록·세그먼트 주소에 쿼리를 붙이지 않으므로, .m3u8을 줄 때
// 받은 쿼리 중 profile·sid만 안의 상대 주소(하위 재생목록, EXT-X-MAP, 세그먼트, EXT-X-MEDIA URI)에 붙여 준다
// (이미 쿼리가 있으면 &). CMCD는 hls.js가 요청마다 따로 붙이므로 옮기지 않는다(CONTRACT.md 7절).
// 빈 값(?profile=, ?sid=)은 없는 것으로 다룬다.
//
// 요청 로그 한 줄: {t, method, path, status, bytes, ms, range?, rendition?, segment?, sid?, cmcd?, profile, aborted?}
// status는 실제로 보낸 값, 응답 도중 클라이언트가 끊으면 aborted: true와 그때까지 보낸 bytes.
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
const IDLE_RESET_MS = 30_000 // sid 없는 링크만
const PIECE_SECONDS = 0.02 // 한 번에 내보내는 조각 = 지금 속도로 20ms 분량
const BURST_SECONDS = 0.1 // 버킷 상한 = 100ms 분량(조각 두 개보다 작지 않게). 타이머가 늦어도 토큰을 버리지 않는다
const MIN_PIECE = 1024
const MAX_PIECE = 64 * 1024
const MAX_WAIT_MS = 50 // 속도가 바뀌는 순간을 놓치지 않게 이보다 오래 자지 않는다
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

/** elapsed초에 걸린 구간: { bps, until(그 구간이 끝나는 elapsed초, 끝없으면 Infinity) } */
export function stepAt(profile, elapsed) {
  const { steps, loop } = profile
  if (!steps.length) return { bps: Infinity, until: Infinity }
  const finite = steps.every((s) => s.seconds !== null)
  const cycle = loop && finite ? steps.reduce((a, s) => a + s.seconds, 0) : null
  let start = cycle ? Math.floor(elapsed / cycle) * cycle : 0
  for (const s of steps) {
    if (s.seconds === null) return { bps: s.bps, until: Infinity }
    if (elapsed < start + s.seconds) return { bps: s.bps, until: start + s.seconds }
    start += s.seconds
  }
  return { bps: steps.at(-1).bps, until: Infinity }
}

/** 프로필 시작 뒤 elapsed초일 때의 속도(bps). 제한 없음이면 Infinity */
export const rateAt = (profile, elapsed) => stepAt(profile, elapsed).bps

/** 프로필 시각 a초부터 b초까지 허락된 비트 수(구간 경계에서 나눠 적분). 단위는 bps × 프로필 초 */
export function bitsBetween(profile, a, b) {
  let bits = 0
  for (let t = a; t < b; ) {
    const { bps, until } = stepAt(profile, t)
    if (bps === Infinity) return Infinity
    const end = Math.min(b, until > t ? until : t + 1e-9)
    bits += bps * (end - t)
    t = end
  }
  return bits
}

const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' })

/** 한 클라이언트의 회선. 프로필 시계와 토큰 버킷을 가진다. 같은 링크의 동시 요청은 버킷을 도착 순서로 나눠 쓴다 */
export class Link {
  constructor(profile, timeScale = 1, now = performance.now()) {
    this.profile = profile
    this.timeScale = timeScale
    this.t0 = now
    this.last = now
    this.seen = now
    this.tokens = 0
    this.queue = []
    this.pumping = false
  }

  /** 실제 ms → 프로필 초 */
  elapsed(now) {
    return (now - this.t0) / 1000 / this.timeScale
  }

  bytesPerSecond(now = performance.now()) {
    return rateAt(this.profile, this.elapsed(now)) / 8
  }

  pieceSize(now = performance.now()) {
    const r = this.bytesPerSecond(now)
    return r === Infinity ? MAX_PIECE : Math.max(MIN_PIECE, Math.min(MAX_PIECE, Math.floor(r * PIECE_SECONDS)))
  }

  capacity(now) {
    const head = this.queue[0]?.n ?? 0
    return Math.max(2 * head, 2 * this.pieceSize(now), this.bytesPerSecond(now) * BURST_SECONDS)
  }

  refill(now) {
    if (now <= this.last) return
    // 프로필 초 동안의 비트 × timeScale = 실제 초 동안의 비트(속도는 실제 초당 비트다)
    const bytes = (bitsBetween(this.profile, this.elapsed(this.last), this.elapsed(now)) * this.timeScale) / 8
    this.last = now
    this.tokens = Math.min(this.tokens + bytes, this.capacity(now))
  }

  /** n바이트를 보낼 토큰을 얻을 때까지 기다린다. signal이 끊기면 AbortError로 끝나고 토큰은 쓰지 않는다 */
  take(n, signal) {
    if (signal?.aborted) return Promise.reject(abortError())
    return new Promise((resolve, reject) => {
      const waiter = { n, resolve, reject, signal }
      if (signal) {
        waiter.onAbort = () => {
          const i = this.queue.indexOf(waiter)
          if (i >= 0) this.queue.splice(i, 1)
          reject(abortError())
        }
        signal.addEventListener('abort', waiter.onAbort, { once: true })
      }
      this.queue.push(waiter)
      this.pump()
    })
  }

  async pump() {
    if (this.pumping) return
    this.pumping = true
    try {
      while (this.queue.length) {
        const now = performance.now()
        this.seen = now // 전송 중에는 링크가 살아 있다
        this.refill(now)
        const head = this.queue[0]
        if (this.tokens >= head.n) {
          this.tokens -= head.n
          this.queue.shift()
          head.signal?.removeEventListener('abort', head.onAbort)
          head.resolve()
          continue
        }
        const rate = this.bytesPerSecond(now)
        const wait = rate > 0 ? ((head.n - this.tokens) / rate) * 1000 : MAX_WAIT_MS
        await delay(Math.min(Math.max(wait, 1), MAX_WAIT_MS))
      }
    } finally {
      this.pumping = false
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
  const q = parseCmcd(url.searchParams.get('CMCD') || undefined)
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

/** base 안의 파일 경로. base 자신이나 밖이면 null */
function inside(base, urlPath) {
  let rel
  try {
    rel = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  if (rel.includes('\0')) return null
  const file = resolve(base, `.${rel.startsWith('/') ? rel : `/${rel}`}`)
  return file.startsWith(base + sep) ? file : null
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
 * @param {number} [opts.idleResetMs] sid 없는 링크가 이만큼 쉬면 시계를 0으로(시험에서 짧게)
 */
export function createLabServer(opts = {}) {
  const cfg = {
    mediaDir: resolve(opts.mediaDir ?? defaultMediaDir()),
    webDir: resolve(opts.webDir ?? join(ROOT, 'dist', 'web')),
    contractDir: resolve(opts.contractDir ?? join(ROOT, 'contract')),
    resultsDir: resolve(opts.resultsDir ?? process.env.LAB_RESULTS_DIR ?? join(ROOT, 'results')),
    timeScale: opts.timeScale ?? Number(process.env.LAB_PROFILE_TIMESCALE ?? 1),
    idleResetMs: opts.idleResetMs ?? IDLE_RESET_MS,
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

  /** 링크 키: sid가 있으면 sid로만, 없으면 클라이언트 주소 */
  const linkKey = (sid, address) => (sid ? `sid:${sid}` : `addr:${address ?? '?'}`)

  /** 이 요청에 쓸 링크. profile이 none이면 링크를 지우고 null(다음 실행이 새 시계로 시작하게) */
  function linkFor(key, hasSid, profileName) {
    const profile = profiles[profileName]
    if (!profile.steps.length) {
      state.links.delete(key)
      return null
    }
    const now = performance.now()
    let link = state.links.get(key)
    const stale = !link || link.profile !== profile || (!hasSid && now - link.seen > cfg.idleResetMs)
    if (stale) {
      link = new Link(profile, cfg.timeScale, now)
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
  async function writeBody(res, source, link, counter) {
    const ac = new AbortController()
    const onClose = () => ac.abort()
    res.once('close', onClose)
    const gone = () => res.destroyed || res.writableEnded
    try {
      const chunks = Buffer.isBuffer(source) ? [source] : source
      for await (const chunk of chunks) {
        for (let off = 0; off < chunk.length; ) {
          if (gone()) return
          const piece = chunk.subarray(off, off + (link ? link.pieceSize() : chunk.length))
          if (link) await link.take(piece.length, ac.signal)
          if (gone()) return
          counter.bytes += piece.length
          off += piece.length
          if (!res.write(piece)) await drainedOrClosed(res)
        }
      }
      if (!gone()) res.end()
    } catch (err) {
      if (err.name !== 'AbortError') throw err
    } finally {
      res.off('close', onClose)
    }
  }

  function serveMedia(req, res, url, entry) {
    const file = inside(cfg.mediaDir, url.pathname.slice('/media'.length))
    Object.assign(entry, describeMediaPath(url.pathname))
    const cmcd = cmcdOf(url, req.headers)
    const sid = url.searchParams.get('sid') || (typeof cmcd?.sid === 'string' && cmcd.sid) || undefined
    if (sid) entry.sid = sid
    if (cmcd) entry.cmcd = cmcd
    const asked = url.searchParams.get('profile') || undefined
    if (asked && !Object.hasOwn(profiles, asked))
      return send(res, 400, { error: 'UNKNOWN_PROFILE', profiles: Object.keys(profiles) })
    entry.profile = asked ?? state.profile
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'METHOD_NOT_ALLOWED' })
    if (!isFile(file)) return send(res, 404, 'not found', 'text/plain; charset=utf-8')

    const ext = extname(file)
    let body
    let size
    if (ext === '.m3u8') {
      const q = new URLSearchParams()
      for (const key of PROPAGATE) if (url.searchParams.get(key)) q.set(key, url.searchParams.get(key))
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

    const link = linkFor(linkKey(sid, req.socket.remoteAddress), Boolean(sid), entry.profile)
    const source = body ? body.subarray(start, end + 1) : createReadStream(file, { start, end })
    writeBody(res, source, link, entry.counter).catch((err) => {
      console.error(`media ${url.pathname}: ${err.message}`)
      if (res.headersSent) return res.destroy()
      res.removeHeader('Content-Range')
      send(res, 500, { error: 'READ_FAILED' })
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
    let tooLarge = false
    req.on('data', (c) => {
      if (tooLarge) return // 413을 보낸 뒤 오는 청크는 버린다
      size += c.length
      if (size > BEACON_LIMIT) {
        tooLarge = true
        chunks.length = 0
        res.setHeader('Connection', 'close')
        send(res, 413, { error: 'TOO_LARGE' })
      } else chunks.push(c)
    })
    req.on('end', () => {
      if (tooLarge || res.writableEnded) return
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
      if (!Object.hasOwn(profiles, name)) return send(res, 400, { error: 'UNKNOWN_PROFILE', profiles: Object.keys(profiles) })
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
    const path = url.pathname === '/' ? '/index.html' : url.pathname
    let file = inside(cfg.webDir, path)
    if (!isFile(file) && !extname(path)) file = inside(cfg.webDir, `${path}.html`)
    if (!isFile(file)) {
      const hint = existsSync(cfg.webDir) ? '' : ` (${cfg.webDir} 없음 — pnpm build)`
      return send(res, 404, `not found${hint}`, 'text/plain; charset=utf-8')
    }
    const type = MIME[extname(file)] ?? 'application/octet-stream'
    if (req.method === 'HEAD') {
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': statSync(file).size })
      return res.end()
    }
    const stream = createReadStream(file)
    stream.once('open', () => {
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': statSync(file).size })
      stream.pipe(res)
    })
    stream.once('error', (err) => {
      console.error(`web ${url.pathname}: ${err.message}`)
      if (!res.headersSent) send(res, 500, 'read failed', 'text/plain; charset=utf-8')
      else res.destroy()
    })
    res.once('close', () => stream.destroy())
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
          ...(res.writableFinished ? {} : { aborted: true }),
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
    /** 시험용: sid(또는 주소)의 링크 */
    link: (sid, address = '127.0.0.1') => state.links.get(linkKey(sid, address)),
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
