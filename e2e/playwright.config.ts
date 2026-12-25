import { defineConfig, devices } from '@playwright/test'

// Runs against the app started with `docker compose up`.
export default defineConfig({
  testDir: 'tests',
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${process.env.WEB_PORT ?? '5173'}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: devices['Desktop Chrome'] },
    { name: 'phone', use: devices['Pixel 7'] },
    // Safari handles focus, scrolling and hovering differently, which these depend on.
    { name: 'safari', use: devices['Desktop Safari'], testMatch: ['dashboard.spec.ts', 'settings.spec.ts', 'lessons.spec.ts'] },
    // Relies on a polyfill to open things on hover.
    { name: 'firefox', use: devices['Desktop Firefox'], testMatch: 'settings.spec.ts' },
  ],
})
