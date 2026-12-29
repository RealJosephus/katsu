import { globSync } from 'node:fs'
import { posix } from 'node:path'
import { defineConfig } from 'vite'

const entries = globSync('**/*.ts', {
  cwd: 'src',
  exclude: ['**/*.worker.ts', '**/*.d.ts'],
})
  .sort()
  .map((file) => {
    const path = file.replaceAll('\\', '/')
    return [path.slice(0, -3), posix.join('src', path)]
  })

export default defineConfig({
  appType: 'mpa',
  publicDir: false,
  base: './',
  server: {
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        '**/.local/**',
        '**/tests/**',
        '**/e2e/**',
      ],
    },
  },
  build: {
    target: 'es2023',
    rolldownOptions: {
      input: Object.fromEntries(entries),
      preserveEntrySignatures: 'strict',
      output: { entryFileNames: '[name].js' },
    },
  },
})
