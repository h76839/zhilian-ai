import { defineConfig } from '@playwright/test'

const preview = process.env.QUIZ_PREVIEW === '1'
const baseURL = 'http://127.0.0.1:5187'
export default defineConfig({
  testDir: './tests',
  outputDir: '.local/test-results',
  workers: 1,
  reporter: 'list',
  use: {
    baseURL, channel: 'chrome', viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `node node_modules/vite/bin/vite.js ${preview ? 'preview' : ''} --host 127.0.0.1 --port 5187`,
    url: baseURL,
    reuseExistingServer: false,
  },
})
