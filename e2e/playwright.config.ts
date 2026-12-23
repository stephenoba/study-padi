import { defineConfig, devices } from '@playwright/test'

// Runs against the app started with `docker compose up`.
export default defineConfig({
  testDir: 'tests',
  globalSetup: './global-setup.ts',
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${process.env.WEB_PORT ?? '5173'}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: devices['Desktop Chrome'] },
    { name: 'phone', use: devices['Pixel 7'] },
    // Safari handles focus and scrolling differently, which the menu depends on.
    { name: 'safari', use: devices['Desktop Safari'], testMatch: 'dashboard.spec.ts' },
  ],
})
