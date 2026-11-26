// 대역폭 프로필 시험: step-down 첫 구간(10 Mbps)과 둘째 구간(2 Mbps)의 실측 속도가 ±20% 안.
// 구간 길이는 timeScale 0.1로 20초 → 2초로 줄인다.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { startLab, stream } from './helpers.mjs'
import { loadProfiles, rateAt } from './server.mjs'

const SCALE = 0.1
const STEP_MS = 20_000 * SCALE
const BIG = 8 * 1024 * 1024
let t

before(async () => {
  t = await startLab({
    server: { timeScale: SCALE },
    files: { 'media/pattern/ladder-4/fmp4/1080p/seg_000.m4s': Buffer.alloc(BIG, 7) },
  })
})
after(() => t.stop())

/** samples [[ms, bytes]]에서 [from, to] 구간의 Mbps */
function mbpsBetween(samples, from, to) {
  const at = (ms) => samples.filter(([s]) => s <= ms).at(-1)?.[1] ?? 0
  return ((at(to) - at(from)) * 8) / ((to - from) / 1000) / 1e6
}

describe('대역폭 프로필', () => {
  test('step-down: 10 Mbps 다음 2 Mbps (±20%)', async () => {
    const samples = []
    const ac = new AbortController()
    const path = `${t.tree.ladder}/1080p/seg_000.m4s?profile=step-down&sid=throttle-step`
    const done = stream(`${t.base}${path}`, {
      signal: ac.signal,
      onChunk: (bytes, ms) => {
        samples.push([ms, bytes])
        if (ms > STEP_MS * 2 - 100) ac.abort()
      },
    }).catch((err) => (err.name === 'AbortError' ? null : Promise.reject(err)))
    await done

    const first = mbpsBetween(samples, 250, STEP_MS - 250)
    const second = mbpsBetween(samples, STEP_MS + 250, STEP_MS * 2 - 250)
    console.log(`  step-down measured: ${first.toFixed(2)} Mbps → ${second.toFixed(2)} Mbps`)
    assert.ok(Math.abs(first - 10) <= 2, `first step ${first.toFixed(2)} Mbps, want 10 ±20%`)
    assert.ok(Math.abs(second - 2) <= 0.4, `second step ${second.toFixed(2)} Mbps, want 2 ±20%`)
  })

  test('none은 제한하지 않는다', async () => {
    const started = performance.now()
    const { status, total } = await stream(`${t.base}${t.tree.ladder}/1080p/seg_000.m4s?profile=none&sid=throttle-none`)
    const mbps = (total * 8) / ((performance.now() - started) / 1000) / 1e6
    assert.equal(status, 200)
    assert.equal(total, BIG)
    assert.ok(mbps > 50, `none: ${mbps.toFixed(1)} Mbps`)
  })

  test('같은 sid의 동시 요청은 한 회선(버킷)을 나눠 쓴다', async () => {
    const path = `${t.tree.ladder}/1080p/seg_000.m4s?profile=steady-10m&sid=throttle-shared`
    const ac = new AbortController()
    const counts = [0, 0]
    const stop = 1500
    const run = (i) =>
      stream(`${t.base}${path}`, {
        signal: ac.signal,
        onChunk: (bytes, ms) => {
          counts[i] = bytes
          if (ms > stop) ac.abort()
        },
      }).catch((err) => (err.name === 'AbortError' ? null : Promise.reject(err)))
    await Promise.all([run(0), run(1)])
    const mbps = ((counts[0] + counts[1]) * 8) / (stop / 1000) / 1e6
    assert.ok(mbps < 12.5, `two parallel requests got ${mbps.toFixed(2)} Mbps total on a 10 Mbps link`)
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

  test('none은 Infinity', () => assert.equal(rateAt(profiles.none, 10), Infinity))
})
