import { defineConfig } from '@playwright/test'
const remote = process.env.STUDIO_URL
const baseURL = remote ?? 'http://127.0.0.1:5189/kinetic-studio/'
export default defineConfig({
  testDir: 'tests/browser',
  timeout: 120_000,
  workers: 1,
  reporter: 'line',
  expect: { timeout: 12000 },
  use: {
    baseURL,
    channel: process.env.STUDIO_CHROME || undefined,
    viewport: { width: 1480, height: 940 },
    reducedMotion: 'reduce',
    launchOptions: { args: ['--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: remote
    ? undefined
    : {
        command: 'npm run preview -- --port 5189 --strictPort',
        url: baseURL,
        reuseExistingServer: false,
        timeout: 60000,
      },
})
