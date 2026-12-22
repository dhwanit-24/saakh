import { defineConfig, devices } from '@playwright/test';

// Full-story browser tests against the TEST Supabase project (never live), at phone and PC size.
// Test logins come from the git-ignored .env.test.local; the dev server's test sign-in box uses them.
// Run: npx.cmd playwright test   (starts `npm run dev` on port 5173 if it isn't running)
try { process.loadEnvFile('.env.test.local'); } catch { /* the sign-in step reports what is missing */ }

export default defineConfig({
  testDir: 'e2e',
  testMatch: /.*\.e2e\.ts/,
  outputDir: 'e2e/results',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 20_000 }, // the test project's connection sometimes takes several seconds; the app itself gives up at 25
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    channel: 'chrome',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: { command: 'npm.cmd run dev', url: 'http://localhost:5173', reuseExistingServer: true, timeout: 60_000 },
  projects: [
    { name: 'setup', testMatch: /auth\.e2e\.ts/ },
    { name: 'phone', dependencies: ['setup'], testIgnore: /auth\.e2e\.ts/, use: { ...devices['Pixel 7'], channel: 'chrome', viewport: { width: 390, height: 844 } } },
    { name: 'pc', dependencies: ['setup'], testIgnore: /auth\.e2e\.ts/, use: { channel: 'chrome', viewport: { width: 1440, height: 900 } } },
  ],
});
