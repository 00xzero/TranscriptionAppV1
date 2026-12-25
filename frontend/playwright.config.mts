import { defineConfig, devices } from '@playwright/test'
import { APP_URL } from './e2e/stack/config.mjs'

/**
 * Browser tests, grouped by domain in e2e/tests/. A test tagged @full is
 * left out of the pull-request run (`npm run e2e:pr`). `npm run e2e:safari` runs
 * them in WebKit, the engine Safari is built on, but for the recordings: it has
 * no pretend microphone.
 */
const chromium = {
  name: 'chromium',
  use: {
    ...devices['Desktop Chrome'],
    permissions: ['microphone'],
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  },
}
const webkit = {
  name: 'webkit',
  // Without a graphics card WebKit redraws the whole page for each frame of any
  // movement, even the dot that pulses in the header. So no movement here, and
  // not a Mac's two pixels for one.
  use: { ...devices['Desktop Safari'], deviceScaleFactor: 1, contextOptions: { reducedMotion: 'reduce' as const } },
  testIgnore: '**/recording/**',
  grepInvert: /@not-webkit/,
}

export default defineConfig({
  testDir: './e2e/tests',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // A test that fails now and then is fixed or taken out, never retried.
  retries: 0,
  workers: process.env.CI ? 4 : 3,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: APP_URL,
    actionTimeout: 15_000,
    // On GitHub without the film of the screen, which costs every test a seventh of its time.
    trace: { mode: 'retain-on-failure', screenshots: !process.env.CI },
  },
  projects: [process.env.E2E_BROWSER === 'webkit' ? webkit : chromium],
})
