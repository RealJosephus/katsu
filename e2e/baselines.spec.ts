import { test, expect } from '@playwright/test'
import { catalog } from '../tests/fixtures/catalog'

test('reads each baseline from a local file without services or shared memory', async ({
  page,
  baseURL,
}) => {
  const external: string[] = []
  page.on('request', (req) => {
    if (req.url().startsWith('http') && !req.url().startsWith(baseURL! + '/'))
      external.push(req.url())
  })
  await page.route('**/sources.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  )
  await page.goto('/sources.html')
  const rows = await page.evaluate(
    async (cases) => {
      if (crossOriginIsolated) throw new Error('Expected ordinary browser isolation')
      const path = '/io/source.js'
      const { blobSource, memorySource }: typeof import('../src/io/source') = await import(path)
      return Promise.all(
        cases.map(async (entry) => {
          const file = new File([JSON.stringify(entry)], 'case.json')
          const a = blobSource(file)
          const b = memorySource(new Uint8Array(await file.arrayBuffer()))
          const source = await a.read(0, a.size)
          const memory = await b.read(0, b.size)
          if (source.length !== memory.length || source.some((v, i) => v !== memory[i]))
            throw new Error('Source mismatch')
          return JSON.parse(new TextDecoder().decode(source)) as typeof entry
        }),
      )
    },
    [...catalog],
  )
  expect(rows).toEqual(catalog)
  expect(rows.map((row) => row.family)).toEqual(['MMD', 'KK / KKS', 'VRM', 'Mixed'])
  for (const [i, version] of ['VMD 0002', 'Custom 0.0.0', 'VRMA 1.0', 'KKEx v3'].entries()) {
    expect(rows[i]!.source).toContain(version)
    expect(rows[i]!.pending).toBeTruthy()
  }
  expect(external).toEqual([])
})
