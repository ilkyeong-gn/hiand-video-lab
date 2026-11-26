// L2 player 소유. CONTRACT.md 6절 L2 기준을 Chromium으로 확인한다(LAB_TEST_PORT=8282 pnpm e2e).
// 미디어는 .seed-media(12초, ladder-4/fmp4). L3가 없어도 돌아야 하므로 subs=none으로 연다.
// iOS 기본 HLS(native)·ManagedMediaSource는 Chromium과 다르니 Safari·iOS 시뮬레이터에서 따로 본다.
import { expect, type Page, test } from '@playwright/test'
import type { BeaconEvent } from '../shared/contract.ts'

let pageErrors: string[] = []

test.beforeEach(({ page }) => {
  pageErrors = []
  page.on('pageerror', (err) => pageErrors.push(err.message))
})

test.afterEach(() => {
  expect(pageErrors).toEqual([])
})

async function openLab(page: Page, query: string): Promise<void> {
  await page.goto(`/lab.html?${query}`)
  await page.waitForFunction(() => window.__lab?.ready === true)
}

const labEvents = (page: Page) => page.evaluate(() => window.__lab!.events)
const videoHeight = (page: Page) => page.evaluate(() => window.__lab!.video.videoHeight)
const currentChoice = (page: Page) => page.evaluate(() => window.__lab!.engine.currentChoice())

/** video.play() 호출 수를 센다. reject를 주면 첫 호출만 그 이름의 DOMException으로 거부한다 */
async function countPlayCalls(page: Page, rejectFirstWith?: string): Promise<void> {
  await page.addInitScript((name) => {
    const state = window as unknown as { playCalls: number }
    state.playCalls = 0
    const original = HTMLMediaElement.prototype.play
    let rejectNext = name
    HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
      state.playCalls++
      if (rejectNext) {
        const err = new DOMException('rejected by e2e', rejectNext)
        rejectNext = null
        return Promise.reject(err)
      }
      return original.call(this)
    }
  }, rejectFirstWith ?? null)
}

/** 지금 위치를 읽는 순간에 화질 버튼을 누른다(위치 오차를 정확히 재려고) */
function clickQualityAt(page: Page, quality: string): Promise<{ time: number; seen: number }> {
  return page.evaluate((value) => {
    const lab = window.__lab!
    const time = lab.video.currentTime
    const seen = lab.events.length
    document.querySelector<HTMLButtonElement>(`button[data-quality="${value}"]`)!.click()
    return { time, seen }
  }, quality)
}

async function levelSwitchedAfter(page: Page, seen: number): Promise<Extract<BeaconEvent, { type: 'levelSwitched' }>> {
  await expect
    .poll(async () => (await labEvents(page)).slice(seen).some((event) => event.type === 'levelSwitched'), { timeout: 10_000 })
    .toBe(true)
  const event = (await labEvents(page)).slice(seen).find((item) => item.type === 'levelSwitched')
  return event as Extract<BeaconEvent, { type: 'levelSwitched' }>
}

test('hlsjs: 화질 4개를 알고, 720 고정이면 videoHeight가 720, auto로 돌아간다', async ({ page }) => {
  await openLab(page, 'engine=hlsjs&subs=none&run=e2e-hlsjs')

  const heights = await page.evaluate(() => window.__lab!.engine.levels().map((level) => level.height))
  expect([...heights].sort((a, b) => b - a)).toEqual([1080, 720, 480, 360])
  await expect(page.locator('[data-role="quality-buttons"] button')).toHaveText(['자동', /^1080p/, /^720p/, /^480p/, /^360p/])
  await expect(page.locator('[data-role="mode"]')).toBeVisible()

  // auto가 처음부터 720을 고를 수 있어서, 360으로 한 번 내린 뒤 720으로 올려 전환을 확실히 본다.
  await page.locator('input[name="mode"][value="immediate"]').check()
  await page.locator('button[data-quality="360"]').click()
  await expect.poll(() => videoHeight(page), { timeout: 10_000 }).toBe(360)
  const seen = (await labEvents(page)).length
  await page.locator('button[data-quality="720"]').click()
  await expect.poll(() => videoHeight(page), { timeout: 10_000 }).toBe(720)
  expect(await currentChoice(page)).toBe(720)
  await expect(page.locator('button[data-quality="720"]')).toHaveAttribute('aria-pressed', 'true')
  await expect
    .poll(async () =>
      (await labEvents(page))
        .slice(seen)
        .some((event) => event.type === 'levelSwitched' && event.reportedBy === 'engine' && event.height === 720 && !event.auto),
    )
    .toBe(true)
  expect(await labEvents(page)).toContainEqual(
    expect.objectContaining({ type: 'levelRequested', choice: 720, mode: 'immediate' }),
  )

  await page.locator('button[data-quality="auto"]').click()
  expect(await currentChoice(page)).toBe('auto')
  expect(
    await page.evaluate(() => (window.__lab!.engine.hlsInstance!() as { autoLevelEnabled: boolean }).autoLevelEnabled),
  ).toBe(true)
  await expect(page.locator('button[data-quality="auto"]')).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => localStorage.getItem('video-lab.quality'))).toBe('auto')
})

test('hlsjs: 고른 화질을 저장했다가 다시 열면 되살린다(E7)', async ({ page }) => {
  await openLab(page, 'engine=hlsjs&subs=none&run=e2e-saved')
  await page.locator('button[data-quality="480"]').click()
  expect(await labEvents(page)).toContainEqual(expect.objectContaining({ type: 'saved', key: 'video-lab.quality', value: '480' }))

  await page.reload()
  await page.waitForFunction(() => window.__lab?.ready === true)
  expect(await currentChoice(page)).toBe(480)
  await expect(page.locator('button[data-quality="480"]')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => videoHeight(page), { timeout: 10_000 }).toBe(480)
})

test('swap: 화질을 바꾼 뒤 재생 위치를 0.5초 안으로 되살린다', async ({ page }) => {
  await openLab(page, 'engine=swap&subs=none&run=e2e-swap')
  const heights = await page.evaluate(() => window.__lab!.engine.levels().map((level) => level.height))
  expect(heights).toEqual([1080, 720, 480, 360])
  await expect(page.locator('[data-role="mode"]')).toBeHidden()

  await expect.poll(() => page.evaluate(() => window.__lab!.video.currentTime), { timeout: 10_000 }).toBeGreaterThan(2)
  const to720 = await clickQualityAt(page, '720')
  const switched = await levelSwitchedAfter(page, to720.seen)
  expect(switched).toMatchObject({ height: 720, auto: false, reportedBy: 'videoHeight' })
  expect(Math.abs(switched.mediaTime! - to720.time)).toBeLessThan(0.5)
  expect(await videoHeight(page)).toBe(720)
  expect(await page.evaluate(() => window.__lab!.video.currentSrc)).toContain('master-720p.m3u8')
  await expect.poll(() => page.evaluate(() => window.__lab!.video.paused)).toBe(false)

  const toAuto = await clickQualityAt(page, 'auto')
  const back = await levelSwitchedAfter(page, toAuto.seen)
  expect(back.auto).toBe(true)
  expect(Math.abs(back.mediaTime! - toAuto.time)).toBeLessThan(0.5)
  expect(new URL(await page.evaluate(() => window.__lab!.video.currentSrc)).pathname).toMatch(/\/master\.m3u8$/)

  // 재생 중 교체는 끊김으로 센다(E2b 끊기는 시간)
  const stalls = (await labEvents(page)).filter((event) => event.type === 'stall')
  expect(stalls.filter((event) => event.phase === 'end').length).toBeGreaterThanOrEqual(2)
})

test('native: 화질 메뉴를 숨기고 videoHeight로 화질을 남긴다', async ({ page }) => {
  await openLab(page, 'engine=native&subs=none&run=e2e-native')
  expect(await page.evaluate(() => window.__lab!.engine.levels())).toEqual([])
  await expect(page.locator('[data-role="quality"]')).toBeHidden()
  await expect
    .poll(async () => (await labEvents(page)).find((event) => event.type === 'levelSwitched'), { timeout: 10_000 })
    .toMatchObject({ reportedBy: 'videoHeight', auto: true })
  await expect.poll(async () => (await labEvents(page)).some((event) => event.type === 'firstFrame')).toBe(true)
})

test('hlsjs-mms: ManagedMediaSource가 없는 Chromium에서는 error를 내고 끝낸다', async ({ page }) => {
  await countPlayCalls(page)
  await openLab(page, 'engine=hlsjs-mms&subs=none&run=e2e-mms')
  expect(await labEvents(page)).toContainEqual(
    expect.objectContaining({ type: 'error', fatal: true, detail: expect.stringContaining('ManagedMediaSource') }),
  )
  await expect(page.locator('[data-role="quality"]')).toBeHidden()
  await expect(page.locator('[data-role="status"]')).toContainText('ManagedMediaSource')
  // 재생을 시작하지 않으니 거짓 autoplay blocked도 없다
  expect(await page.evaluate(() => (window as unknown as { playCalls: number }).playCalls)).toBe(0)
  const events = await labEvents(page)
  expect(events.some((event) => event.type === 'note' && event.text.startsWith('autoplay'))).toBe(false)
  expect(events).toContainEqual(expect.objectContaining({ type: 'note', text: expect.stringContaining('playback not started') }))
})

test('session 이벤트는 처음 한 번, 앱 밖이면 가로 모드 버튼을 숨긴다', async ({ page }) => {
  await openLab(page, 'engine=hlsjs&subs=none&run=e2e-session&profile=steady-10m&quality=auto&cap=1')
  const events = await labEvents(page)
  expect(events[0]).toMatchObject({
    type: 'session',
    run: 'e2e-session',
    params: { engine: 'hlsjs', subs: 'none', profile: 'steady-10m', quality: 'auto', cap: true },
  })
  expect(
    await page.evaluate(() => (window.__lab!.engine.hlsInstance!() as { config: { capLevelToPlayerSize: boolean } }).config.capLevelToPlayerSize),
  ).toBe(true)
  expect(events.filter((event) => event.type === 'session')).toHaveLength(1)
  const session = await page.evaluate(() => window.__lab!.session)
  expect(events.every((event) => event.session === session && event.run === 'e2e-session')).toBe(true)
  await expect(page.locator('[data-role="orientation"]')).toBeHidden()
})

test('앱 셸 JS 채널이 있으면 가로 모드 버튼이 postMessage를 보낸다', async ({ page }) => {
  await page.addInitScript(() => {
    const sent: string[] = []
    ;(window as unknown as { sent: string[] }).sent = sent
    window.VideoLab = { postMessage: (message: string) => void sent.push(message) }
  })
  await openLab(page, 'engine=native&subs=none&run=e2e-orientation')
  await page.locator('button[data-orientation="landscape"]').click()
  expect(await page.evaluate(() => (window as unknown as { sent: string[] }).sent)).toEqual([
    JSON.stringify({ type: 'orientation', value: 'landscape' }),
  ])
})

test('실행 순서표: P0 실험 링크에 run이 붙고 /lab.html로 간다', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('[data-experiment]')).toHaveCount(7)
  await page.locator('#run-tail').fill('sim-ios27-r1')
  const link = page.locator('[data-experiment="E2b"] a').first()
  await expect(link).toHaveAttribute('href', /run=E2b-subscustom-sim-ios27-r1/)
  await expect(page.locator('[data-experiment="E2b"] a').nth(1)).toHaveAttribute('href', /run=E2b-subsnative-sim-ios27-r1/)
  await expect(page.locator('[data-experiment="E5"] a').first()).toHaveAttribute('href', /quality=auto/)
  await expect(page.locator('[data-experiment="E7"] a').first()).toHaveAttribute('href', /quality=saved/)
  await link.click()
  await page.waitForFunction(() => window.__lab?.ready === true)
  expect(await page.evaluate(() => window.__lab!.params)).toMatchObject({
    engine: 'swap',
    run: 'E2b-subscustom-sim-ios27-r1',
    quality: 'auto',
  })
})

test('quality=auto면 저장값을 읽지도 쓰지도 않고, quality=720이면 720으로 시작한다', async ({ page }) => {
  await openLab(page, 'engine=hlsjs&subs=none&run=e2e-q-saved')
  await page.locator('button[data-quality="480"]').click()
  expect(await page.evaluate(() => localStorage.getItem('video-lab.quality'))).toBe('480')

  await openLab(page, 'engine=hlsjs&subs=none&run=e2e-q-auto&quality=auto')
  expect(await currentChoice(page)).toBe('auto')
  await page.locator('button[data-quality="720"]').click()
  expect(await currentChoice(page)).toBe(720)
  expect(await page.evaluate(() => localStorage.getItem('video-lab.quality'))).toBe('480')
  expect((await labEvents(page)).some((event) => event.type === 'saved')).toBe(false)

  await openLab(page, 'engine=hlsjs&subs=none&run=e2e-q-720&quality=720')
  expect(await currentChoice(page)).toBe(720)
  await expect.poll(() => videoHeight(page), { timeout: 10_000 }).toBe(720)
  expect(await labEvents(page)).toContainEqual(expect.objectContaining({ type: 'note', text: 'initial quality 720 (query)' }))
})

test('master 재생목록 주소마다 profile과 sid=<session>을 붙인다', async ({ page }) => {
  const requested: string[] = []
  page.on('request', (request) => requested.push(request.url()))
  await openLab(page, 'engine=hlsjs&subs=none&run=e2e-sid&profile=steady-10m&quality=auto')
  const session = await page.evaluate(() => window.__lab!.session)
  const masters = requested.map((url) => new URL(url)).filter((url) => /\/master[^/]*\.m3u8$/.test(url.pathname))
  expect(masters.length).toBeGreaterThan(0)
  for (const url of masters) {
    expect(url.searchParams.get('sid')).toBe(session)
    expect(url.searchParams.get('profile')).toBe('steady-10m')
  }
  // CMCD sid와 같은 값
  expect(await page.evaluate(() => (window.__lab!.engine.hlsInstance!() as { config: { cmcd?: { sessionId?: string } } }).config.cmcd?.sessionId)).toBe(session)

  await openLab(page, 'engine=swap&subs=none&run=e2e-sid-swap&quality=auto')
  const swapSession = await page.evaluate(() => window.__lab!.session)
  await expect.poll(() => page.evaluate(() => window.__lab!.video.currentTime), { timeout: 10_000 }).toBeGreaterThan(0.5)
  const { seen } = await clickQualityAt(page, '480')
  await levelSwitchedAfter(page, seen)
  const src = new URL(await page.evaluate(() => window.__lab!.video.currentSrc))
  expect(src.pathname).toMatch(/master-480p\.m3u8$/)
  expect(src.searchParams.get('sid')).toBe(swapSession)
})

test('자동 재생이 막히면 firstFrame 기준을 사용자가 재생을 누른 순간으로 다시 잡는다', async ({ page }) => {
  await countPlayCalls(page, 'NotAllowedError')
  await openLab(page, 'engine=hlsjs&subs=none&run=e2e-blocked&quality=auto')
  await expect
    .poll(async () => (await labEvents(page)).some((event) => event.type === 'note' && event.text === 'autoplay blocked: NotAllowedError'))
    .toBe(true)
  await expect(page.locator('[data-role="status"]')).toContainText('자동 재생이 막혔다')
  expect((await labEvents(page)).some((event) => event.type === 'firstFrame')).toBe(false)

  const waitedMs = 1500
  await page.waitForTimeout(waitedMs) // 사용자가 재생을 누르기까지의 시간. firstFrame에 들어가면 안 된다
  await page.evaluate(() => window.__lab!.video.play())
  await expect.poll(async () => (await labEvents(page)).find((event) => event.type === 'firstFrame')).toBeTruthy()
  const firstFrame = (await labEvents(page)).find((event) => event.type === 'firstFrame') as { ms: number }
  expect(firstFrame.ms).toBeGreaterThanOrEqual(0)
  expect(firstFrame.ms).toBeLessThan(waitedMs)
})

test('NotAllowedError 밖의 play 거부는 error 비콘과 화면에 그대로 남긴다', async ({ page }) => {
  await countPlayCalls(page, 'NotSupportedError')
  await openLab(page, 'engine=hlsjs&subs=none&run=e2e-play-error&quality=auto')
  await expect
    .poll(async () => (await labEvents(page)).find((event) => event.type === 'error' && event.detail.includes('NotSupportedError')))
    .toMatchObject({ fatal: false, detail: 'play(): NotSupportedError: rejected by e2e' })
  expect((await labEvents(page)).some((event) => event.type === 'note' && event.text.startsWith('autoplay'))).toBe(false)
  await expect(page.locator('[data-role="status"]')).toContainText('재생 실패: play(): NotSupportedError')
})

test('끝나면 떨어진 프레임 최종값을 보낸다(값이 같아도)', async ({ page }) => {
  await openLab(page, 'engine=hlsjs&subs=none&run=e2e-dropped&quality=auto')
  await expect.poll(() => page.evaluate(() => window.__lab!.video.currentTime), { timeout: 10_000 }).toBeGreaterThan(0.5)
  await page.evaluate(() => {
    window.__lab!.video.currentTime = window.__lab!.video.duration - 0.6
  })
  await page.waitForFunction(() => window.__lab!.video.ended, undefined, { timeout: 10_000 })
  const dropped = (await labEvents(page)).filter((event) => event.type === 'droppedFrames')
  expect(dropped.length).toBeGreaterThanOrEqual(1)
  expect(dropped.at(-1)).toMatchObject({ total: expect.any(Number) })
  expect((dropped.at(-1) as { total: number }).total).toBeGreaterThan(0)
})

test('L3 HUD의 접기/펼치기 버튼이 눌린다(빈 자리는 영상으로 넘긴다)', async ({ page }) => {
  await openLab(page, 'engine=native&subs=none&run=e2e-hud&quality=auto')
  // L3(web/hud)가 그린 진짜 HUD. 처음에는 접혀 있다.
  const bar = page.locator('[data-role="hud"] .lab-hud-bar')
  const panel = page.locator('[data-role="hud"] .lab-hud-panel')
  await expect(bar).toHaveAttribute('aria-expanded', 'false')
  await expect(panel).toBeHidden()

  await bar.click({ timeout: 3_000 })
  await expect(bar).toHaveAttribute('aria-expanded', 'true')
  await expect(panel).toBeVisible()
  await expect(page.locator('[data-role="hud"] [data-lab-hud]')).toHaveAttribute('data-expanded', 'true')

  await bar.click({ timeout: 3_000 })
  await expect(bar).toHaveAttribute('aria-expanded', 'false')
  await expect(panel).toBeHidden()

  // 컨테이너 자체는 클릭을 영상으로 넘긴다
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('[data-role="hud"]')!).pointerEvents)).toBe('none')
})
