// L5 subclock e2e (Chromium). LAB_TEST_PORT=8393 pnpm e2e
// subs=frame: 숨김 트랙의 큐를 프레임 시계(requestVideoFrameCallback)로 그린다.
// - subs-test.html: 연속 재생 중 새로 시작한 c02…c10이 예정 시각 ±50ms 안에 shown, 비콘 renderer가 frame
// - 재진입(c00 한가운데로 되감기)·탐색(c06 한가운데로 건너뛰기) 뒤 c00·c06을 재지 않는다
// - /lab.html에서 비콘 cue의 renderer가 frame
// 미디어는 12초 씨앗(.seed-media, 30fps, CONTRACT.md 7절).
import { expect, test, type Page } from '@playwright/test'
import { beaconShapeErrors } from '../hud/beacon'
import type { BeaconEvent, CueEvent } from '../shared/contract'

const TOLERANCE_S = 0.05
/** 여기까지 재생하고 멈춘다 */
const EVAL_END = 11.3

interface ScreenChange {
  ids: string[] // 자막 상자에 보이는 큐 ID
  mediaTime: number // 그 화면을 처음 본 rAF 때의 video.currentTime
}

declare global {
  interface Window {
    __frameScreen?: ScreenChange[]
  }
}

let pageErrors: string[] = []

test.beforeEach(({ page }) => {
  pageErrors = []
  page.on('pageerror', (err) => pageErrors.push(err.message))
})

test.afterEach(() => {
  expect(pageErrors).toEqual([])
})

/** 렌더러의 말과 따로, 매 프레임 자막 상자를 들여다보며 보이는 큐 ID가 바뀔 때마다 적는다 */
async function watchScreen(page: Page) {
  await page.addInitScript(() => {
    window.__frameScreen = []
    let last: string | null = null
    const tick = () => {
      const video = document.querySelector('video')
      if (video) {
        const ids = [...document.querySelectorAll<HTMLElement>('.lab-subs-box .lab-subs-cue')]
          .filter((span) => {
            const rect = span.getBoundingClientRect()
            return rect.width > 0 && rect.height > 0
          })
          .map((span) => span.dataset.cueId ?? '')
        const key = ids.join(',')
        if (key !== last) {
          last = key
          window.__frameScreen!.push({ ids, mediaTime: video.currentTime })
        }
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

/** /beacon POST 본문을 모은다 */
function collectBeacons(page: Page): string[] {
  const bodies: string[] = []
  page.on('request', (req) => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/beacon') bodies.push(req.postData() ?? '')
  })
  return bodies
}

interface VttCue {
  id: string
  start: number
  end: number
}

/** 씨앗 VTT에서 큐 ID와 시각만 읽는다 */
async function loadVtt(page: Page, lang: string): Promise<VttCue[]> {
  const text = await (await page.request.get(`/media/subtitles/${lang}.vtt`)).text()
  const toSec = (t: string) => t.split(':').reduce((acc, part) => acc * 60 + Number(part), 0)
  const cues = [...text.replace(/\r/g, '').matchAll(/^(c\d{2,})\n(\S+)\s+-->\s+(\S+)/gm)].map((m) => ({
    id: m[1]!,
    start: toSec(m[2]!),
    end: toSec(m[3]!),
  }))
  expect(cues.length, `${lang}.vtt 큐`).toBeGreaterThanOrEqual(6)
  return cues
}

/**
 * Chromium이 HLS를 바로 재생하지 못하면 engine=native 시험은 건너뛴다.
 * 첫 빈 페이지에서 본다. 시험 페이지를 탐침으로 열면 그 페이지의 늦은 비콘이 뒤에 붙인 collectBeacons에 섞인다
 */
async function skipIfNoNativeHls(page: Page, engine: 'native' | 'hlsjs') {
  if (engine !== 'native') return
  const ok = await page.evaluate(() => document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '')
  test.skip(!ok, '이 Chromium은 HLS를 기본 재생하지 못한다')
}

async function waitReady(page: Page) {
  await page.waitForFunction(() => window.__subsTest?.ready === true, null, { timeout: 20_000 })
}

/** 재생 위치가 t에 닿을 때까지 기다린다. pause면 그 프레임에서 멈춘다 */
async function waitForTime(page: Page, t: number, pause = false) {
  await page.waitForFunction(
    ([until, stop]) => {
      const v = window.__subsTest?.video
      if (!v || !(v.ended || v.currentTime >= until)) return false
      if (stop) v.pause()
      return true
    },
    [t, pause] as const,
    { timeout: 45_000, polling: 'raf' },
  )
}

async function seekTo(page: Page, t: number) {
  await page.evaluate((to) => {
    window.__subsTest!.video.currentTime = to
  }, t)
}

const cueEventsOf = async (page: Page) => (await page.evaluate(() => window.__subsTest?.cueEvents ?? [])) as CueEvent[]
const screenOf = async (page: Page) => (await page.evaluate(() => window.__frameScreen ?? [])) as ScreenChange[]
const offsetMs = (e: CueEvent) => Math.round((e.mediaTime - e.scheduledStart) * 1000)

function printEvents(label: string, events: CueEvent[]) {
  console.log(label)
  console.table(events.map((e) => ({ type: e.type, cueId: e.cueId, scheduled: e.scheduledStart, mediaTime: e.mediaTime, offsetMs: offsetMs(e) })))
}

for (const engine of ['hlsjs', 'native'] as const) {
  test(`frame (engine=${engine}): c02…c10이 예정 시각 ±50ms 안에 shown이고 비콘 renderer가 frame이다`, async ({ page }) => {
    await skipIfNoNativeHls(page, engine)
    await watchScreen(page)
    const beaconBodies = collectBeacons(page)
    await page.goto(`/subs-test.html?subs=frame&lang=KO&engine=${engine}&run=e2e-frame-subs`)
    await waitReady(page)
    expect(await page.evaluate(() => window.__subsTest?.renderer?.kind)).toBe('frame')
    expect(await page.evaluate(() => window.__subsTest?.engine.kind)).toBe(engine)
    // 이 Chromium에서는 rVFC 시계를 쓴다(rAF 대체는 단위 시험이 본다)
    expect(await page.evaluate(() => typeof HTMLVideoElement.prototype.requestVideoFrameCallback)).toBe('function')
    await waitForTime(page, EVAL_END, true)

    const cues = await loadVtt(page, 'ko')
    // 붙인 순간(위치 0) 이미 시작한 c00은 재지 않는다. 0 뒤에 시작해 멈추기 전에 나오는 큐가 대상이다
    const expected = cues.filter((c) => c.start > 0 && c.start < EVAL_END - 0.05)
    expect(expected.map((c) => c.id)).toEqual(['c02', 'c04', 'c06', 'c08', 'c10'])

    const cueEvents = await cueEventsOf(page)
    printEvents(`frame engine=${engine}`, cueEvents)
    const shown = cueEvents.filter((e) => e.type === 'cueShown')
    expect(shown.map((e) => e.cueId)).toEqual(expected.map((c) => c.id))
    for (const e of shown) {
      expect(e.scheduledStart, e.cueId).toBe(expected.find((c) => c.id === e.cueId)!.start)
      expect(Math.abs(e.mediaTime - e.scheduledStart), `${e.cueId} mediaTime ${e.mediaTime}`).toBeLessThanOrEqual(TOLERANCE_S)
    }
    const hidden = cueEvents.filter((e) => e.type === 'cueHidden').map((e) => e.cueId)
    expect(hidden).toEqual(expected.filter((c) => c.end < EVAL_END - 0.05).map((c) => c.id))

    // 화면에 그려진 시각(렌더러의 말과 따로 잰 값)도 같은 범위 안
    const screen = await screenOf(page)
    console.table(screen.map((s) => ({ ids: s.ids.join(','), mediaTime: s.mediaTime })))
    for (const c of expected) {
      const first = screen.find((s) => s.ids.includes(c.id))
      expect(first, `${c.id}가 화면에 보였다`).toBeDefined()
      expect(Math.abs(first!.mediaTime - c.start), `${c.id} 보인 시각 ${first!.mediaTime}`).toBeLessThanOrEqual(TOLERANCE_S)
    }

    // 비콘: 큐 이벤트마다 하나, BeaconEvent 모양, renderer는 frame
    await expect.poll(() => beaconBodies.filter((b) => b.includes('"type":"cue"')).length, { timeout: 5_000 }).toBe(cueEvents.length)
    const cueBeacons: Extract<BeaconEvent, { type: 'cue' }>[] = []
    for (const body of beaconBodies) {
      const parsed: unknown = JSON.parse(body)
      expect(beaconShapeErrors(parsed), body).toEqual([])
      const event = parsed as BeaconEvent
      if (event.type === 'cue') cueBeacons.push(event)
    }
    for (const e of cueBeacons) {
      expect(e.renderer).toBe('frame')
      expect(e.run).toBe('e2e-frame-subs')
      if (e.phase === 'shown') expect(Math.abs(e.offsetMs), e.cueId).toBeLessThanOrEqual(TOLERANCE_S * 1000)
    }
  })
}

test('frame (engine=hlsjs): 재진입·탐색 뒤 이미 시작한 c00·c06은 재지 않고, 그 뒤 새로 시작한 큐만 잰다', async ({ page }) => {
  await watchScreen(page)
  await page.goto('/subs-test.html?subs=frame&lang=KO&engine=hlsjs&run=e2e-frame-seek')
  await waitReady(page)

  // 1) c02가 보이는 도중 c00 한가운데로 되감는다(재진입). c00은 재지 않고, 다시 시작하는 c02는 잰다
  await waitForTime(page, 2.4)
  await seekTo(page, 0.9)
  // 2) c02가 다시 보이는 도중 c06 한가운데로 건너뛴다. c06은 재지 않고, 그 뒤 c08은 잰다
  await waitForTime(page, 2.4)
  await seekTo(page, 6.9)
  await waitForTime(page, 8.4, true)

  const cueEvents = await cueEventsOf(page)
  printEvents('frame seek', cueEvents)
  expect(cueEvents.map((e) => `${e.type}:${e.cueId}`)).toEqual(['cueShown:c02', 'cueShown:c02', 'cueShown:c08'])
  for (const e of cueEvents) {
    expect(Math.abs(e.mediaTime - e.scheduledStart), `${e.cueId} mediaTime ${e.mediaTime}`).toBeLessThanOrEqual(TOLERANCE_S)
  }

  // 그래도 화면은 따라간다: 되감은 뒤 c00, 건너뛴 뒤 c06이 그려졌다
  const screen = await screenOf(page)
  console.table(screen.map((s) => ({ ids: s.ids.join(','), mediaTime: s.mediaTime })))
  const drawnAt = (id: string, from: number, to: number) =>
    screen.some((s) => s.ids.includes(id) && s.mediaTime >= from && s.mediaTime < to)
  expect(drawnAt('c00', 0.85, 1.8), 'c00 재진입 뒤 그림').toBe(true)
  expect(drawnAt('c06', 6.85, 7.8), 'c06 탐색 뒤 그림').toBe(true)
})

test('frame (engine=native): swap처럼 pause 없이 src를 바꿔도 되살린 뒤 루프가 다시 돌고 c00을 그리거나 재지 않는다', async ({ page }) => {
  await skipIfNoNativeHls(page, 'native')
  await watchScreen(page)
  await page.goto('/subs-test.html?subs=frame&lang=KO&engine=native&run=e2e-frame-swap')
  await waitReady(page)

  // c04가 보이는 도중 src를 다시 넣고 loadedmetadata에서 위치를 되살린 뒤 곧바로 play(web/player/swap.ts와 같은 순서)
  await waitForTime(page, 4.5)
  const screenBefore = await page.evaluate(() => {
    const v = window.__subsTest!.video
    const t = v.currentTime
    v.addEventListener(
      'loadedmetadata',
      () => {
        v.currentTime = t
        void v.play()
      },
      { once: true },
    )
    v.src = v.currentSrc
    return window.__frameScreen!.length
  })
  await waitForTime(page, 8.4, true)

  const cueEvents = await cueEventsOf(page)
  printEvents('frame swap', cueEvents)
  // c04는 교체로 끊겨 cueHidden 없이 맞춘다. 되살린 뒤 새로 시작한 c06·c08은 잰다
  expect(cueEvents.map((e) => `${e.type}:${e.cueId}`)).toEqual([
    'cueShown:c02',
    'cueHidden:c02',
    'cueShown:c04',
    'cueShown:c06',
    'cueHidden:c06',
    'cueShown:c08',
  ])
  for (const e of cueEvents.filter((x) => x.type === 'cueShown')) {
    expect(Math.abs(e.mediaTime - e.scheduledStart), `${e.cueId} mediaTime ${e.mediaTime}`).toBeLessThanOrEqual(TOLERANCE_S)
  }
  // 교체 대기(위치 0) 동안 c00을 그리지 않았고, 되살린 뒤 화면이 c04→c06→c08을 따라갔다
  const after = (await screenOf(page)).slice(screenBefore)
  console.table(after.map((s) => ({ ids: s.ids.join(','), mediaTime: s.mediaTime })))
  expect(after.some((s) => s.ids.includes('c00')), 'swap 뒤 c00').toBe(false)
  for (const id of ['c06', 'c08']) expect(after.some((s) => s.ids.includes(id)), `swap 뒤 ${id}`).toBe(true)
})

test('/lab subs=frame: 비콘 cue의 renderer가 frame이다', async ({ page }) => {
  const beaconBodies = collectBeacons(page)
  await page.goto('/lab.html?engine=hlsjs&subs=frame&quality=auto&run=e2e-frame')
  await page.waitForFunction(() => window.__lab?.ready === true, null, { timeout: 20_000 })
  const shownCount = () =>
    page.evaluate(() => window.__lab!.events.filter((e) => e.type === 'cue' && e.phase === 'shown').length)
  await expect.poll(shownCount, { timeout: 20_000 }).toBeGreaterThanOrEqual(2)
  await page.evaluate(() => window.__lab!.video.pause())

  const events = (await page.evaluate(() => window.__lab!.events)) as BeaconEvent[]
  const cues = events.filter((e): e is Extract<BeaconEvent, { type: 'cue' }> => e.type === 'cue')
  console.table(cues.map((e) => ({ phase: e.phase, cueId: e.cueId, offsetMs: e.offsetMs, renderer: e.renderer })))
  expect(cues.length).toBeGreaterThanOrEqual(2)
  for (const e of cues) {
    expect(e.renderer).toBe('frame')
    expect(e.run).toBe('e2e-frame')
  }
  const session = events.find((e) => e.type === 'session')
  expect(session?.type === 'session' && session.params.subs).toBe('frame')

  // 실제로 /beacon에 보낸 본문도 renderer가 frame
  await expect.poll(() => beaconBodies.filter((b) => b.includes('"type":"cue"')).length, { timeout: 5_000 }).toBeGreaterThanOrEqual(2)
  for (const body of beaconBodies.filter((b) => b.includes('"type":"cue"'))) {
    expect((JSON.parse(body) as Extract<BeaconEvent, { type: 'cue' }>).renderer).toBe('frame')
  }
})
