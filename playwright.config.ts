// 감독자 소유. 레인마다 LAB_TEST_PORT를 다르게 줘서 동시에 돌려도 부딪히지 않게 한다(CONTRACT.md 4절).
import { defineConfig, devices } from '@playwright/test'

const port = Number(process.env.LAB_TEST_PORT ?? 8282)
// e2e는 늘 12초 씨앗 미디어로 돈다. L1 머지 뒤 media/(3분)가 생겨도 시험 기대값이 바뀌지 않게 한다.
const mediaDir = process.env.LAB_MEDIA_DIR ?? '.seed-media'

export default defineConfig({
  testDir: 'web',
  testMatch: '**/*.e2e.ts',
  timeout: 60_000,
  retries: 0,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${port}` },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `pnpm build && LAB_MEDIA_DIR=${mediaDir} LAB_PORT=${port} pnpm exec vite preview --strictPort`,
    url: `http://127.0.0.1:${port}/lab.html`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
