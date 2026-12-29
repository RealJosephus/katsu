import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4173'
const engines = ['chromium', 'firefox', 'webkit'] as const
const selected = process.env.BROWSERS?.split(' ') ?? [...engines]
const projects = selected.map((name) => {
  const browserName = engines.find((engine) => engine === name)
  if (!browserName) throw new Error('Unknown browser: ' + name)
  return { name, use: { browserName } }
})

export default defineConfig({
  testDir: './e2e',
  forbidOnly: true,
  use: { baseURL, trace: 'retain-on-failure' },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: baseURL + '/io/source.js',
  },
  projects,
})
