// 대역폭 프로필 시험. 구간 길이는 timeScale 0.1로 20초 → 2초로 줄인다.
// - step-down 네 구간(10 → 2 → 0.8 → 10 Mbps)의 실측 속도가 각각 ±5% 안
// - 감속 순간에 동시 요청 두 개가 모두 끝난다(FIFO, 큰 조각이 굶지 않는다)
// - 클라이언트가 끊으면 기다리던 토큰 요청이 취소되고, 로그에 aborted: true
// - 프로필 시계: sid가 있으면 sid로만 나누고 쉬어도 이어진다. sid가 없으면 주소로 묶고 쉬면 0으로,
//   전송 중에는 쉬는 것이 아니다. profile=none이 오면 링크를 지운다
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { after, before, describe, test } from 'node:test'
import { nextRequestLog, startLab, stream } from './helpers.mjs'
import { bitsBetween, Link, loadProfiles, rateAt } from './server.mjs'

const SCALE = 0.1
const STEP_MS = 20_000 * SCALE
const BIG = 8 * 1024 * 1024
const SEG = (name) => `media/pattern/ladder-4/fmp4/1080p/${name}`
const files = {
  [SEG('seg_000.m4s')]: Buffer.alloc(BIG, 7),
  [SEG('seg_001.m4s')]: Buffer.alloc(2_700_000, 8),
  [SEG('seg_002.m4s')]: Buffer.alloc(100_000, 9),
  [SEG('seg_003.m4s')]: Buffer.alloc(1_250_000, 10),
}
let t

before(async () => {
  t = await startLab({ server: { timeScale: SCALE, idleResetMs: 300 }, files })
})
after(() => t.stop())

const url = (seg, query) => `${t.base}${t.tree.ladder}/1080p/${seg}?${query}`
const swallowAbort = (p) => p.catch((err) => (err.name === 'AbortError' ? null : Promise.reject(err)))

/** samples [[ms, bytes]]에서 [from, to] 구간의 Mbps */
function mbpsBetween(samples, from, to) {
  const at = (ms) => samples.filter(([s]) => s <= ms).at(-1)?.[1] ?? 0
  return ((at(to) - at(from)) * 8) / ((to - from) / 1000) / 1e6
}

describe('토큰 버킷 실측', () => {
  test('step-down 네 구간이 각각 ±5%: 10 → 2 → 0.8 → 10 Mbps', async () => {
    const samples = []
    const ac = new AbortController()
    await swallowAbort(
      stream(url('seg_000.m4s', 'profile=step-down&sid=step'), {
        signal: ac.signal,
        onChunk: (bytes, ms) => {
          samples.push([ms, bytes])
          if (ms > STEP_MS * 4 - 100) ac.abort()
        },
      }),
    )
    const want = [10, 2, 0.8, 10]
    const got = want.map((_, i) => mbpsBetween(samples, STEP_MS * i + 250, STEP_MS * (i + 1) - 250))
    console.log(`  step-down measured: ${got.map((v) => v.toFixed(2)).join(' → ')} Mbps`)
    got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= want[i] * 0.05, `step ${i + 1}: ${v.toFixed(3)} Mbps, want ${want[i]} ±5%`))
  })

  test('감속 순간 동시 요청 두 개가 모두 끝난다', { timeout: 15_000 }, async () => {
    const q = 'profile=step-down&sid=decel'
    const started = performance.now()
    const big = stream(url('seg_001.m4s', q)) // 2.7 MB: 10 Mbps 구간에서 시작해 2 Mbps 구간에서 끝난다
    await delay(STEP_MS - 100)
    const small = stream(url('seg_002.m4s', q)) // 감속 직전에 들어온 작은 요청
    const [a, b] = await Promise.all([big, small])
    const took = performance.now() - started
    assert.deepEqual([a.status, a.total, b.status, b.total], [200, 2_700_000, 200, 100_000])
    // 남은 ~0.3 MB를 2 Mbps로 나눠 쓰면 감속 뒤 ~1.2초. 굶으면 훨씬 길어진다
    assert.ok(took < STEP_MS + 2000, `took ${Math.round(took)} ms`)
  })

  test('none은 제한하지 않는다', async () => {
    const started = performance.now()
    const { status, total } = await stream(url('seg_000.m4s', 'profile=none&sid=none'))
    const mbps = (total * 8) / ((performance.now() - started) / 1000) / 1e6
    assert.equal(status, 200)
    assert.equal(total, BIG)
    assert.ok(mbps > 50, `none: ${mbps.toFixed(1)} Mbps`)
  })

  test('같은 sid의 동시 요청은 한 회선(버킷)을 나눠 쓴다', async () => {
    const ac = new AbortController()
    const counts = [0, 0]
    const stop = 1500
    const run = (i) =>
      swallowAbort(
        stream(url('seg_000.m4s', 'profile=steady-10m&sid=shared'), {
          signal: ac.signal,
          onChunk: (bytes, ms) => {
            counts[i] = bytes
            if (ms > stop) ac.abort()
          },
        }),
      )
    await Promise.all([run(0), run(1)])
    const mbps = ((counts[0] + counts[1]) * 8) / (stop / 1000) / 1e6
    assert.ok(mbps < 10.5, `two parallel requests got ${mbps.toFixed(2)} Mbps total on a 10 Mbps link`)
    assert.ok(counts[0] > 0 && counts[1] > 0, `both progressed: ${counts}`)
  })
})

describe('연결 종료', () => {
  test('끊긴 요청: 로그에 status 그대로, aborted: true, 보낸 bytes', async () => {
    const ac = new AbortController()
    const logged = nextRequestLog(t.lab, (l) => l.sid === 'abort')
    await swallowAbort(
      stream(url('seg_000.m4s', 'profile=steady-10m&sid=abort'), {
        signal: ac.signal,
        onChunk: (bytes) => bytes > 200_000 && ac.abort(),
      }),
    )
    const line = await logged
    assert.equal(line.status, 200)
    assert.equal(line.aborted, true)
    assert.ok(line.bytes > 200_000 && line.bytes < BIG, `bytes ${line.bytes}`)
    assert.equal(Object.keys(line).at(-1), 'aborted')
  })

  test('끝까지 받은 요청에는 aborted가 없다', async () => {
    const logged = nextRequestLog(t.lab, (l) => l.sid === 'complete')
    await stream(url('seg_002.m4s', 'profile=none&sid=complete'))
    assert.equal('aborted' in (await logged), false)
  })

  test('Link.take: 취소하면 대기열에서 빠지고 토큰을 쓰지 않는다', async () => {
    const profile = { name: 'slow', loop: false, steps: [{ seconds: null, bps: 8000 }] } // 1000 B/s
    const link = new Link(profile, 1)
    const ac = new AbortController()
    const big = link.take(50_000, ac.signal) // 50초 걸릴 요청
    const next = link.take(100) // 뒤에 선 작은 요청
    await delay(30)
    ac.abort()
    await assert.rejects(big, { name: 'AbortError' })
    assert.equal(link.queue.some((w) => w.n === 50_000), false)
    assert.equal(link.tokens < 100, true) // 취소된 요청이 토큰을 가져가지 않았다
    const started = performance.now()
    await next // 앞 요청이 빠졌으니 100바이트(0.1초)만 기다린다
    assert.ok(performance.now() - started < 300, 'queued request was not blocked by the cancelled one')
    assert.equal(link.queue.length, 0)
  })
})

describe('프로필 시계(링크)', () => {
  const hit = (seg, q) => stream(url(seg, q))

  test('sid가 다르면 같은 주소여도 시계가 따로 간다', async () => {
    await hit('seg_002.m4s', 'profile=step-down&sid=clock-a')
    await delay(50)
    await hit('seg_002.m4s', 'profile=step-down&sid=clock-b')
    const [a, b] = [t.lab.link('clock-a'), t.lab.link('clock-b')]
    assert.ok(a && b && a !== b)
    assert.ok(b.t0 - a.t0 >= 40)
  })

  test('sid가 있으면 쉬어도(idleReset보다 길게) 시계가 이어진다', async () => {
    await hit('seg_002.m4s', 'profile=step-down&sid=clock-keep')
    const first = t.lab.link('clock-keep')
    await delay(500) // idleResetMs 300보다 길게
    await hit('seg_002.m4s', 'profile=step-down&sid=clock-keep')
    assert.equal(t.lab.link('clock-keep'), first)
  })

  test('sid가 없으면 쉬면 0부터, 전송 중은 쉬는 것이 아니다', async () => {
    await hit('seg_002.m4s', 'profile=none') // 주소 링크를 비운다
    await hit('seg_003.m4s', 'profile=step-down') // 1.25 MB @10 Mbps ≈ 1초 전송(idleReset 300ms보다 길다)
    const during = t.lab.link(undefined)
    await hit('seg_002.m4s', 'profile=step-down')
    assert.equal(t.lab.link(undefined), during, 'long transfer must keep the link alive')
    await delay(500)
    await hit('seg_002.m4s', 'profile=step-down')
    assert.notEqual(t.lab.link(undefined), during, 'idle address link restarts its clock')
  })

  test('profile=none 요청이 오면 그 링크를 지운다', async () => {
    await hit('seg_002.m4s', 'profile=step-down&sid=clock-none')
    assert.ok(t.lab.link('clock-none'))
    await hit('seg_002.m4s', 'profile=none&sid=clock-none')
    assert.equal(t.lab.link('clock-none'), undefined)
  })

  test('프로필이 바뀌면 시계가 0부터', async () => {
    await hit('seg_002.m4s', 'profile=step-down&sid=clock-switch')
    const first = t.lab.link('clock-switch')
    await hit('seg_002.m4s', 'profile=outage&sid=clock-switch')
    assert.notEqual(t.lab.link('clock-switch'), first)
    assert.equal(t.lab.link('clock-switch').profile.name, 'outage')
  })
})

describe('profiles.json', () => {
  const profiles = loadProfiles()

  test('계약의 다섯 이름', () => {
    assert.deepEqual(Object.keys(profiles).sort(), ['lte-trace', 'none', 'outage', 'steady-10m', 'step-down'])
  })

  test('step-down 모양: 10 → 2 → 0.8 → 10 Mbps, 20초마다', () => {
    const p = profiles['step-down']
    assert.deepEqual([0, 19.9, 20, 39.9, 40, 59.9, 60, 600].map((s) => rateAt(p, s) / 1e6), [10, 10, 2, 2, 0.8, 0.8, 10, 10])
  })

  test('outage: 20초 뒤 2초 동안 0', () => {
    const p = profiles.outage
    assert.deepEqual([0, 19.9, 20, 21.9, 22, 300].map((s) => rateAt(p, s) / 1e6), [10, 10, 0, 0, 10, 10])
  })

  test('lte-trace: 합성 표시, 1초 단위 0.5~15 Mbps, 반복', () => {
    const p = profiles['lte-trace']
    assert.equal(p.synthetic, true)
    assert.ok(p.steps.every((s) => s.seconds === 1 && s.bps >= 0.5e6 && s.bps <= 15e6))
    assert.equal(rateAt(p, 0.5), rateAt(p, p.steps.length + 0.5))
  })

  test('bitsBetween은 구간 경계에서 나눠 적분한다', () => {
    const p = profiles['step-down']
    assert.equal(bitsBetween(p, 19, 21), 10e6 + 2e6)
    assert.equal(bitsBetween(p, 0, 60), 20 * (10e6 + 2e6 + 0.8e6))
    assert.equal(bitsBetween(profiles.outage, 19, 23), 10e6 + 0 + 10e6)
    const lte = profiles['lte-trace']
    const cycle = lte.steps.reduce((a, s) => a + s.bps, 0)
    assert.ok(Math.abs(bitsBetween(lte, 0, lte.steps.length * 2) - 2 * cycle) < 1)
  })

  test('none은 Infinity', () => assert.equal(rateAt(profiles.none, 10), Infinity))
})
