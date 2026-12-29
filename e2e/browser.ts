import type { Page } from '@playwright/test'

type Runtime = typeof import('../src/web/client') &
  typeof import('../src/web/documents') &
  typeof import('../src/document/workspace') &
  typeof import('../src/io/patch')

declare global {
  interface Window {
    runtime: Runtime
  }
}

/** Load production ES modules in an isolated browser context with no application shell. */
export async function openRuntime(page: Page) {
  await page.route('**/runtime.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  )
  await page.goto('/runtime.html')
  await page.evaluate(async () => {
    const paths = ['/web/client.js', '/web/documents.js', '/document/workspace.js', '/io/patch.js']
    window.runtime = Object.assign({}, ...(await Promise.all(paths.map((path) => import(path)))))
  })
}
