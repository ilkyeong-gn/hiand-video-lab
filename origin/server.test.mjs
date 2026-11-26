// origin 시험: MIME, Range 206, CORS, 재생목록 쿼리 전파, API·비콘 응답, 요청 로그 한 줄의 모양, /admin/profile, 이상한 입력
import assert from 'node:assert/strict'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { nextRequestLog, startLab } from './helpers.mjs'
import { describeMediaPath, parseCmcd, propagateQuery } from './server.mjs'

const ROOT = join(fileURLToPath(import.meta.url), '..', '..')

/** fetch 오류의 cause 사슬에 EPIPE나 ECONNRESET이 있어야 한다(서버가 먼저 닫은 경우) */
function assertClosedByServer(err) {
  const codes = []
  for (let e = err; e; e = e.cause) if (e.code) codes.push(e.code)
  assert.ok(codes.some((c) => c === 'EPIPE' || c === 'ECONNRESET'), `unexpected error ${err} (codes: ${codes.join(', ') || 'none'})`)
}
let t

before(async () => {
  t = await startLab()
})
after(() => t.stop())

describe('/media MIME', () => {
  const cases = [
    ['master.m3u8', 'application/vnd.apple.mpegurl'],
    ['720p/seg_000.m4s', 'video/mp4'],
    ['720p/init_1.mp4', 'video/mp4'],
    ['../ts/1080p/seg_002.ts', 'video/mp2t'],
    ['subs/ko/seg_000.vtt', 'text/vtt'],
  ]
  for (const [rel, mime] of cases)
    test(`${rel} → ${mime}`, async () => {
      const res = await fetch(new URL(`${t.tree.ladder}/${rel}`, t.base))
      assert.equal(res.status, 200)
      assert.equal(res.headers.get('content-type').split(';')[0], mime)
      assert.equal(res.headers.get('accept-ranges'), 'bytes')
      assert.equal(res.headers.get('access-control-allow-origin'), '*')
      await res.arrayBuffer()
    })

  test('/media/subtitles/ko.vtt → text/vtt', async () => {
    const res = await fetch(`${t.base}/media/subtitles/ko.vtt`)
    assert.equal(res.headers.get('content-type'), 'text/vtt; charset=utf-8')
    assert.match(await res.text(), /^WEBVTT/)
  })

  test('없는 파일과 미디어 폴더 밖은 404', async () => {
    for (const p of ['/media/nope.m3u8', '/media/%2e%2e/web/index.html', '/media/..%2fweb%2findex.html']) {
      const res = await fetch(`${t.base}${p}`)
      assert.equal(res.status, 404, p)
      await res.text()
    }
  })
})

describe('/media Range', () => {
  const seg = () => readFileSync(join(t.tree.dir, 'media/pattern/ladder-4/fmp4/720p/seg_000.m4s'))
  const get = (range) => fetch(`${t.base}${t.tree.ladder}/720p/seg_000.m4s`, { headers: range ? { Range: range } : {} })

  test('bytes=100-199 → 206과 정확한 바이트', async () => {
    const res = await get('bytes=100-199')
    assert.equal(res.status, 206)
    assert.equal(res.headers.get('content-range'), `bytes 100-199/${seg().length}`)
    assert.equal(res.headers.get('content-length'), '100')
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), seg().subarray(100, 200))
  })

  test('bytes=0-1 (iOS가 처음 보내는 모양)', async () => {
    const res = await get('bytes=0-1')
    assert.equal(res.status, 206)
    assert.equal(res.headers.get('content-range'), `bytes 0-1/${seg().length}`)
    assert.equal((await res.arrayBuffer()).byteLength, 2)
  })

  test('열린 범위와 접미 범위', async () => {
    const open = await get('bytes=4990-')
    assert.equal(open.status, 206)
    assert.equal(open.headers.get('content-range'), 'bytes 4990-4999/5000')
    assert.deepEqual(Buffer.from(await open.arrayBuffer()), seg().subarray(4990))
    const suffix = await get('bytes=-7')
    assert.equal(suffix.headers.get('content-range'), 'bytes 4993-4999/5000')
    assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), seg().subarray(4993))
  })

  test('범위 밖이면 416, 없으면 200 전체', async () => {
    const bad = await get('bytes=9000-')
    assert.equal(bad.status, 416)
    assert.equal(bad.headers.get('content-range'), 'bytes */5000')
    await bad.text()
    const full = await get()
    assert.equal(full.status, 200)
    assert.equal(full.headers.get('content-length'), '5000')
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), seg())
  })

  test('HEAD는 길이만', async () => {
    const res = await fetch(`${t.base}${t.tree.ladder}/720p/seg_000.m4s`, { method: 'HEAD' })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-length'), '5000')
  })

  test('CORS preflight (Range 헤더)', async () => {
    const res = await fetch(`${t.base}${t.tree.ladder}/720p/seg_000.m4s`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://other.local', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'range' },
    })
    assert.equal(res.status, 204)
    assert.equal(res.headers.get('access-control-allow-origin'), '*')
    assert.match(res.headers.get('access-control-allow-headers'), /range/i)
  })
})

describe('재생목록 쿼리 전파', () => {
  test('profile·sid는 하위 주소에 붙고 CMCD는 빠진다', async () => {
    const res = await fetch(`${t.base}${t.tree.ladder}/master.m3u8?profile=steady-10m&sid=s1&CMCD=${encodeURIComponent('br=3000,ot=m')}`)
    const body = await res.text()
    assert.equal(Number(res.headers.get('content-length')), Buffer.byteLength(body))
    assert.match(body, /^720p\/index\.m3u8\?profile=steady-10m&sid=s1$/m)
    assert.match(body, /URI="subs\/ko\/index\.m3u8\?profile=steady-10m&sid=s1"/)
    assert.doesNotMatch(body, /CMCD/)
  })

  test('계약 보충: master-<h>p.m3u8?profile= → 하위 재생목록·EXT-X-MAP·세그먼트까지 같은 프로필, CMCD는 그대로', async () => {
    const q = 'profile=step-down'
    const master = await (await fetch(`${t.base}${t.tree.ladder}/master-720p.m3u8?${q}`)).text()
    assert.match(master, /^720p\/index\.m3u8\?v=1&profile=step-down$/m) // 이미 쿼리가 있으면 &

    const media = await (await fetch(`${t.base}${t.tree.ladder}/720p/index.m3u8?v=1&${q}`)).text()
    assert.match(media, /#EXT-X-MAP:URI="init_1\.mp4\?profile=step-down"/)
    assert.match(media, /^seg_000\.m4s\?profile=step-down$/m)

    // hls.js처럼 받은 주소에 CMCD를 덧붙여 요청한다
    const cmcd = encodeURIComponent('br=3029,ot=v,sid="sess-prop"')
    const logged = nextRequestLog(t.lab, (l) => l.sid === 'sess-prop')
    const seg = await fetch(`${t.base}${t.tree.ladder}/720p/seg_000.m4s?${q}&CMCD=${cmcd}`)
    assert.equal(seg.status, 200)
    await seg.arrayBuffer()
    const line = await logged
    assert.equal(line.profile, 'step-down')
    assert.equal(line.sid, 'sess-prop')
    assert.deepEqual(line.cmcd, { br: 3029, ot: 'v', sid: 'sess-prop' })
  })

  test('쿼리가 없으면 파일 그대로, 절대 주소는 건드리지 않는다', async () => {
    const res = await fetch(`${t.base}${t.tree.ladder}/master.m3u8`)
    assert.equal(await res.text(), readFileSync(join(t.tree.dir, 'media/pattern/ladder-4/fmp4/master.m3u8'), 'utf8'))
    assert.equal(propagateQuery('#EXTM3U\nhttp://cdn/a.m3u8\nb.m3u8?x=1\n', 'p=1'), '#EXTM3U\nhttp://cdn/a.m3u8\nb.m3u8?x=1&p=1\n')
  })
})

describe('GET /api/contents/:id', () => {
  test('contract/content-demo.json 그대로', async () => {
    const res = await fetch(`${t.base}/api/contents/demo`)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8')
    const body = Buffer.from(await res.arrayBuffer())
    assert.deepEqual(body, readFileSync(join(ROOT, 'contract', 'content-demo.json')))
    const { content } = JSON.parse(body)
    assert.equal(content.playbackType, 'HLS')
    assert.ok(content.subtitles.every((s) => s.language && s.url && s.source))
  })

  test('없는 id는 404 JSON', async () => {
    const res = await fetch(`${t.base}/api/contents/nope`)
    assert.equal(res.status, 404)
    assert.deepEqual(await res.json(), { error: 'NOT_FOUND' })
  })
})

describe('POST /beacon', () => {
  const event = { run: 'E4-test-r1', session: 's-beacon', t: 1_795_000_000_000, type: 'firstFrame', ms: 812 }

  test('JSON 한 줄 → 204, beacons.jsonl에 한 줄', async () => {
    const res = await fetch(`${t.base}/beacon`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, // sendBeacon이 보내는 모양
      body: JSON.stringify(event),
    })
    assert.equal(res.status, 204)
    assert.equal(await res.text(), '')
    assert.deepEqual(t.lastLine('beacons.jsonl'), event)
  })

  test('JSON이 아니면 400, 파일은 그대로', async () => {
    const before = readFileSync(t.resultsFile('beacons.jsonl'), 'utf8')
    const res = await fetch(`${t.base}/beacon`, { method: 'POST', body: '{nope' })
    assert.equal(res.status, 400)
    await res.text()
    assert.equal(readFileSync(t.resultsFile('beacons.jsonl'), 'utf8'), before)
  })

  test('GET은 405', async () => {
    const res = await fetch(`${t.base}/beacon`)
    assert.equal(res.status, 405)
    await res.text()
  })
})

describe('요청 로그 results/requests.jsonl', () => {
  const KEYS = ['t', 'method', 'path', 'status', 'bytes', 'ms', 'range', 'rendition', 'segment', 'sid', 'cmcd', 'profile']

  test('한 줄의 모양: {t, method, path, status, bytes, ms, range?, rendition?, segment?, sid?, cmcd?, profile}', async () => {
    const cmcd = 'bl=12000,br=3029,d=6000,mtp=48000,ot=v,sf=h,sid="sess-1",cid="demo",su'
    const logged = nextRequestLog(t.lab, (l) => l.sid === 'sess-1')
    const res = await fetch(`${t.base}${t.tree.ladder}/720p/seg_000.m4s?CMCD=${encodeURIComponent(cmcd)}`, {
      headers: { Range: 'bytes=0-999' },
    })
    await res.arrayBuffer()
    const emitted = await logged
    const line = t.lastLine('requests.jsonl')
    assert.deepEqual(line, emitted)
    assert.deepEqual(Object.keys(line).filter((k) => !KEYS.includes(k)), [])
    assert.equal(typeof line.t, 'number')
    assert.ok(Math.abs(Date.now() - line.t) < 10_000)
    assert.equal(line.method, 'GET')
    assert.equal(line.path, `${t.tree.ladder}/720p/seg_000.m4s`)
    assert.equal(line.status, 206)
    assert.equal(line.bytes, 1000)
    assert.equal(typeof line.ms, 'number')
    assert.equal(line.range, 'bytes=0-999')
    assert.equal(line.rendition, '720p')
    assert.equal(line.segment, 0)
    assert.equal(line.sid, 'sess-1')
    assert.deepEqual(line.cmcd, { bl: 12000, br: 3029, d: 6000, mtp: 48000, ot: 'v', sf: 'h', sid: 'sess-1', cid: 'demo', su: true })
    assert.equal(line.profile, 'none')
  })

  test('선택 필드는 없으면 빠진다, 쿼리 sid가 먼저', async () => {
    const logged = nextRequestLog(t.lab, (l) => l.sid === 'q-sid')
    await (await fetch(`${t.base}${t.tree.ladder}/master.m3u8?sid=q-sid&profile=steady-10m`)).text()
    const line = await logged
    assert.deepEqual(Object.keys(line), ['t', 'method', 'path', 'status', 'bytes', 'ms', 'sid', 'profile'])
    assert.equal(line.sid, 'q-sid')
    assert.equal(line.profile, 'steady-10m')
  })

  test('모르는 profile은 400', async () => {
    const res = await fetch(`${t.base}${t.tree.ladder}/master.m3u8?profile=nope`)
    assert.equal(res.status, 400)
    assert.deepEqual((await res.json()).error, 'UNKNOWN_PROFILE')
  })
})

describe('/admin/profile', () => {
  test('바꾸면 쿼리 없는 미디어 요청이 그 프로필을 쓴다', async () => {
    const res = await fetch(`${t.base}/admin/profile?name=lte-trace`)
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.profile, 'lte-trace')
    assert.equal(body.synthetic, true)
    assert.ok(body.profiles.includes('step-down'))

    const logged = nextRequestLog(t.lab, (l) => l.path.endsWith('/init_1.mp4'))
    await (await fetch(`${t.base}${t.tree.ladder}/720p/init_1.mp4`)).arrayBuffer()
    assert.equal((await logged).profile, 'lte-trace')

    assert.equal((await (await fetch(`${t.base}/admin/profile`)).json()).profile, 'lte-trace')
    assert.equal((await fetch(`${t.base}/admin/profile?name=none`)).status, 200)
  })

  test('모르는 이름은 400', async () => {
    const res = await fetch(`${t.base}/admin/profile?name=nope`)
    assert.equal(res.status, 400)
    await res.text()
  })
})

describe('dist/web 정적 서빙', () => {
  test('/ → index.html, /lab → lab.html, /assets/*.js', async () => {
    const index = await fetch(`${t.base}/`)
    assert.equal(index.headers.get('content-type'), 'text/html; charset=utf-8')
    assert.match(await index.text(), /index/)
    assert.match(await (await fetch(`${t.base}/lab`)).text(), /lab/)
    assert.match(await (await fetch(`${t.base}/lab.html`)).text(), /lab/)
    const js = await fetch(`${t.base}/assets/app.js`)
    assert.equal(js.headers.get('content-type'), 'text/javascript; charset=utf-8')
    await js.text()
  })

  test('웹 폴더 밖은 404', async () => {
    const res = await fetch(`${t.base}/..%2fmedia%2fsubtitles%2fko.vtt`) // fetch가 %2e%2e는 미리 접으므로 %2f로
    assert.equal(res.status, 404)
    await res.text()
  })

  test('웹 폴더 자신(/.%2f)은 파일이 아니다: 옆의 web.html을 내주지 않는다', async () => {
    writeFileSync(join(t.tree.dir, 'web.html'), 'SECRET next to webDir')
    for (const p of ['/.%2f', '/.%2f.', '/%2e%2f']) {
      const res = await fetch(`${t.base}${p}`)
      const body = await res.text()
      assert.doesNotMatch(body, /SECRET/, p)
    }
    const media = await fetch(`${t.base}/media/.%2f`)
    assert.equal(media.status, 404)
    await media.text()
  })

  test('읽을 수 없는 정적 파일은 500, 서버는 계속 산다', async () => {
    const locked = join(t.tree.dir, 'web', 'locked.html')
    writeFileSync(locked, 'x')
    chmodSync(locked, 0o000)
    try {
      const res = await fetch(`${t.base}/locked.html`)
      assert.equal(res.status, 500)
      await res.text()
    } finally {
      chmodSync(locked, 0o644)
    }
    assert.equal((await fetch(`${t.base}/lab.html`)).status, 200)
  })
})

describe('빈 쿼리와 이상한 입력에 죽지 않는다', () => {
  test('빈 ?profile= 와 ?sid= 는 없는 것으로 다룬다', async () => {
    const logged = nextRequestLog(t.lab, (l) => l.path.endsWith('/master.m3u8') && l.sid === undefined)
    const res = await fetch(`${t.base}${t.tree.ladder}/master.m3u8?profile=&sid=`)
    assert.equal(res.status, 200)
    assert.equal(await res.text(), readFileSync(join(t.tree.dir, 'media/pattern/ladder-4/fmp4/master.m3u8'), 'utf8'))
    const line = await logged
    assert.equal(line.profile, 'none')
    assert.equal('sid' in line, false)
  })

  test('빈 ?sid= 는 CMCD sid를 덮지 않는다', async () => {
    const logged = nextRequestLog(t.lab, (l) => l.sid === 'from-cmcd')
    const cmcd = encodeURIComponent('sid="from-cmcd"')
    await (await fetch(`${t.base}${t.tree.ladder}/720p/init_1.mp4?sid=&profile=&CMCD=${cmcd}`)).arrayBuffer()
    assert.equal((await logged).profile, 'none')
  })

  test('?profile=constructor·__proto__ 는 400', async () => {
    for (const name of ['constructor', '__proto__', 'toString']) {
      const res = await fetch(`${t.base}${t.tree.ladder}/720p/seg_000.m4s?profile=${name}`)
      assert.equal(res.status, 400, name)
      await res.text()
    }
    assert.equal((await fetch(`${t.base}/admin/profile?name=constructor`)).status, 400)
  })

  test('1MB 넘는 비콘은 413, 뒤 청크는 버리고 서버는 계속 산다', async () => {
    const before = readFileSync(t.resultsFile('beacons.jsonl'), 'utf8')
    const big = `${JSON.stringify({ run: 'big', session: 's', t: 1, type: 'note', text: 'x'.repeat(2 * 1024 * 1024) })}\n`
    // 서버가 413을 보내고 연결을 닫는 순간 업로드가 아직 진행 중이면 클라이언트는 응답 대신
    // EPIPE·ECONNRESET을 볼 수 있다(타이밍에 따라 다름). 어느 쪽이든 허용한다.
    const outcome = await fetch(`${t.base}/beacon`, { method: 'POST', body: big }).then(
      async (res) => {
        await res.text().catch((err) => assertClosedByServer(err))
        return `status ${res.status}`
      },
      (err) => {
        assertClosedByServer(err)
        return 'connection closed'
      },
    )
    console.log(`  big beacon: ${outcome}`)
    assert.ok(['status 413', 'connection closed'].includes(outcome), outcome)
    assert.equal(readFileSync(t.resultsFile('beacons.jsonl'), 'utf8'), before)
    // 같은 서버가 살아 있고 정상 비콘을 받는다
    const ok = await fetch(`${t.base}/beacon`, { method: 'POST', body: '{"run":"after","session":"s","t":2,"type":"note","text":"ok"}' })
    assert.equal(ok.status, 204)
    assert.equal(t.lastLine('beacons.jsonl').run, 'after')
  })
})

describe('파서', () => {
  test('parseCmcd: 문자열·숫자·토큰·불리언, 따옴표 안 쉼표', () => {
    assert.deepEqual(parseCmcd('br=3000,nor="seg_001.m4s",ot=v,sid="a,b",bs,pr=1.25'), {
      br: 3000,
      nor: 'seg_001.m4s',
      ot: 'v',
      sid: 'a,b',
      bs: true,
      pr: 1.25,
    })
    assert.equal(parseCmcd(''), undefined)
  })

  test('describeMediaPath', () => {
    assert.deepEqual(describeMediaPath('/media/pattern/ladder-4/ts/1080p/seg_012.ts'), { rendition: '1080p', segment: 12 })
    assert.deepEqual(describeMediaPath('/media/pattern/ladder-2/fmp4/master-720p.m3u8'), { rendition: '720p' })
    assert.deepEqual(describeMediaPath('/media/pattern/ladder-2/fmp4/subs/zh-hans/seg_003.vtt'), {
      rendition: 'subs/zh-hans',
      segment: 3,
    })
    assert.deepEqual(describeMediaPath('/media/pattern/ladder-2/fmp4/master.m3u8'), {})
  })
})
