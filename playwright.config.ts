// 감독자 소유. 레인마다 LAB_TEST_PORT를 다르게 줘서 동시에 돌려도 부딪히지 않게 한다(CONTRACT.md 4절).
import { defineConfig, devices } from '@playwright/test'

const port = Number(process.env.LAB_TEST_PORT ?? 8282)

export default defineConfig({
  testDir: 'web',
  testMatch: '**/*.e2e.ts',
  timeout: 60_000,
  retries: 0,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${port}` },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `pnpm build && LAB_PORT=${port} pnpm exec vite preview --strictPort`,
    url: `http://127.0.0.1:${port}/lab.html`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
