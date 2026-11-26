// 감독자 소유(P3 추가 검증). 정지 지점과 웹 전체화면, 전체화면 가능 여부 기록이 도는지.
import { expect, test } from '@playwright/test'

test('holds에서 멈추고 fs=web이면 영상 칸이 화면을 채운다', async ({ page }) => {
  test.setTimeout(60_000)
  await page.goto('/lab.html?engine=hlsjs&subs=custom&lang=EN&quality=auto&run=e2e-fs&holds=10.5&holdMs=1500&fs=web')
  await page.waitForFunction(() => window.__lab?.events.some((e) => e.type === 'note' && e.text.startsWith('hold start 10.5')), null, { timeout: 40_000 })
  const notes = await page.evaluate(() => window.__lab!.events.filter((e) => e.type === 'note').map((e) => (e as { text: string }).text))
  expect(notes.some((t) => t.startsWith('fullscreen caps '))).toBe(true)
  expect(notes.some((t) => t.startsWith('fullscreen web: on'))).toBe(true)
  expect(await page.evaluate(() => window.__lab!.video.paused)).toBe(true)
  const box = await page.locator('[data-role="subs-overlay"]').evaluate((el) => el.closest('.stage')!.getBoundingClientRect())
  const vp = page.viewportSize()!
  expect(Math.round(box.width)).toBe(vp.width)
  expect(Math.round(box.height)).toBe(vp.height)
  // 멈춘 자리(c10)의 자막이 lang=en으로 그려져 있다(씨앗 미디어 자막은 ko·en뿐)
  await expect(page.locator('[data-role="subs-overlay"] [lang="en"]')).toContainText('cue 10')
})
