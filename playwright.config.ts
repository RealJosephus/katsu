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
  projects: [
    ...projects,
    // Keep the default engines intact. Exercise the shaders on hosts without a physical GPU.
    ...(selected.includes('chromium')
      ? [
          {
            name: 'webgpu',
            testMatch: /\b(gpu|skin|viewport|geometry)\.spec\.ts$/,
            use: {
              browserName: 'chromium' as const,
              launchOptions: {
                // Use the same software backend for WebGPU and canvas presentation.
                args: [
                  '--enable-unsafe-webgpu',
                  '--use-webgpu-adapter=swiftshader',
                  '--use-angle=swiftshader',
                  '--enable-unsafe-swiftshader',
                  // Linux also needs a Vulkan compositor and a display to share canvas textures.
                  ...(process.platform === 'linux'
                    ? ['--enable-gpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader']
                    : []),
                ],
              },
            },
          },
        ]
      : []),
  ],
})
