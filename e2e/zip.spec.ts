import { expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { build } from 'vite'
import { archive } from '../tests/assets/archive'

test('reads stored files, checks CRCs and reports native raw DEFLATE support in a worker', async ({
  page,
}) => {
  const built = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    build: {
      write: false,
      target: 'es2023',
      lib: { entry: resolve('e2e/zip.worker.ts'), formats: ['es'] },
    },
  })
  if (!Array.isArray(built)) throw new Error('Missing ZIP worker build')
  const payload = Buffer.alloc(98321)
  for (let i = 0; i < payload.length; i++) payload[i] = i & 255
  const expected = createHash('sha256').update(payload).digest('hex')
  const { bytes } = archive(
    [
      { name: 'corrupt', bytes: Buffer.of(7) },
      { name: 'stored', bytes: payload },
      { name: 'packed', bytes: payload, method: 8, descriptor: 'signed', wideSizes: true },
    ],
    { zip64: true },
  )
  bytes[30 + 'corrupt'.length] = 8
  await page.route('**/zip.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>ZIP</title>' }),
  )
  await page.route('**/input.zip', (route) =>
    route.fulfill({ contentType: 'application/zip', body: bytes }),
  )
  await page.goto('/zip.html')
  const report = await page.evaluate(async (code) => {
    const zip = await (await fetch('/input.zip')).blob()
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    const worker = new Worker(url, { type: 'module' })
    try {
      return await new Promise<{ nativeDeflate: boolean; zip64: boolean; results: unknown[] }>(
        (resolve, reject) => {
          worker.onmessage = ({ data }) =>
            data.error ? reject(new Error(data.error)) : resolve(data)
          worker.onerror = (event) => reject(new Error(event.message))
          worker.postMessage(zip)
        },
      )
    } finally {
      worker.terminate()
      URL.revokeObjectURL(url)
    }
  }, built[0]!.output[0].code)
  expect(report.zip64).toBe(true)
  expect(report.results).toEqual([
    {
      name: 'packed',
      packed: deflateRawSync(payload).length,
      status: report.nativeDeflate ? expected : 'raw-deflate-unavailable',
    },
    { name: 'stored', packed: payload.length, status: expected },
    { name: 'corrupt', packed: 1, status: 'crc-mismatch' },
  ])
})
