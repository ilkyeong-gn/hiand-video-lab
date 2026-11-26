// 감독자 소유(P3). 자동 진행이 조건을 차례로 돌고, 화질 일정이 비콘에 남고, 끝나면 완료 화면으로 오는지.
import { expect, test } from '@playwright/test'

test('auto.html이 E3 hlsjs 세 조건을 차례로 돌고 완료로 돌아온다', async ({ page }) => {
  test.setTimeout(90_000)
  const labVisits: string[] = []
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame() && frame.url().includes('/lab.html')) labVisits.push(frame.url())
  })
  const levelRequests: string[] = []
  page.on('request', (req) => {
    if (req.url().endsWith('/beacon') && req.method() === 'POST') {
      const body = req.postData() ?? ''
      if (body.includes('"levelRequested"')) levelRequests.push(body)
    }
  })
  await page.goto('/auto.html?suite=E3&engines=hlsjs&reps=1&dur=5&wait=0&tag=e2e')
  await expect(page.locator('h1')).toHaveText(/자동 진행 완료 \(3회차\)/, { timeout: 80_000 })
  expect(labVisits).toHaveLength(3)
  const runs = labVisits.map((url) => new URL(url).searchParams.get('run'))
  expect(new Set(runs).size).toBe(3)
  // dur=5라 일정 중 15초 이전 것은 없다 → 화질 요청이 없어야 한다(일정은 첫 playing 기준)
  expect(levelRequests).toHaveLength(0)
})

test('actions 일정대로 화질을 고르고 dur 뒤 멈춘다', async ({ page }) => {
  test.setTimeout(60_000)
  await page.goto('/lab.html?engine=hlsjs&quality=auto&profile=none&run=e2e-pilot&dur=6&actions=1:720,3:auto')
  await page.waitForFunction(() => window.__lab?.events.some((e) => e.type === 'note' && e.text === 'autopilot end'), null, {
    timeout: 40_000,
  })
  const requested = await page.evaluate(() =>
    window.__lab!.events.filter((e) => e.type === 'levelRequested').map((e) => (e as { choice: unknown }).choice),
  )
  expect(requested).toEqual([720, 'auto'])
  expect(await page.evaluate(() => window.__lab!.video.paused)).toBe(true)
})

test('quality=saved면 자동 진행 화질도 저장하고, 다음 화면이 그 값으로 시작한다(E7)', async ({ page }) => {
  test.setTimeout(60_000)
  await page.goto('/lab.html?engine=hlsjs&quality=saved&run=e2e-e7&dur=3&actions=1:720')
  await page.waitForFunction(() => window.__lab?.events.some((e) => e.type === 'saved'), null, { timeout: 30_000 })
  await page.goto('/lab.html?engine=hlsjs&ladder=2&quality=saved&run=e2e-e7-next')
  await page.waitForFunction(() => window.__lab?.events.some((e) => e.type === 'note' && /initial quality 720 \(saved\)/.test(e.text)), null, {
    timeout: 30_000,
  })
})
