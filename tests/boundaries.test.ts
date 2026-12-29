import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

function checkSource(path: string, source: string) {
  const core = /^(io|document|formats|timeline|assets)\//.test(path.replaceAll('\\', '/'))
  if (/(?:from\s+|import\s*\(?\s*)['"][^'"]*\/(?:tests|e2e)\//.test(source))
    throw new Error('Test dependency in ' + path)
  if (
    /\.local(?:[\\/]|['"])|@tauri-apps|__TAURI|['"\x60](?:node:|file:\/\/|[A-Z]:[\\/])|reze-engine|CardBridge|OK_Studio/i.test(
      source,
    )
  ) {
    throw new Error('Host or private dependency in ' + path)
  }
  if (
    core &&
    /(['"]react(?:\/|['"])|navigator\.gpu|(?:from|import)\s*['"][^'"]*\/(?:web|gpu)\/)/.test(source)
  ) {
    throw new Error('Platform dependency in ' + path)
  }
}

it('keeps the web and shared modules independent of host tools', () => {
  for (const path of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
    if (/\.(?:tsx?|css|wgsl)$/.test(path))
      checkSource(path, readFileSync(join('src', path), 'utf8'))
  }
  for (const text of [
    "import('@tauri-apps/api')",
    "fetch('/.local/inputs')",
    "import 'node:fs'",
    "import 'reze-engine'",
  ]) {
    expect(() => checkSource('web/client.ts', text)).toThrow('private')
  }
  expect(() => checkSource('io/test.ts', "import 'react'")).toThrow('Platform')
  expect(() => checkSource('web/client.ts', "import '../../tests/fixtures/kk'")).toThrow('Test')
  expect(() => checkSource('web/client.ts', "import('../../e2e/browser')")).toThrow('Test')
  expect(() => checkSource('formats/scene.ts', 'const target = { node: 1 }')).not.toThrow()
})
