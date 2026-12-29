import { test, expect } from '@playwright/test'

test('reports device availability or verified GPU output, then retries independently', async ({
  page,
}) => {
  test.setTimeout(155_000)
  await page.route('**/device.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
  )
  await page.goto('/device.html')
  for (let i = 0; i < 2; i++) {
    const report = await page.evaluate(async () => {
      const path = '/gpu/probe.js'
      const { runGpuProbe }: typeof import('../src/gpu/probe') = await import(path)
      return runGpuProbe()
    })
    expect(report.attempts.slice(0, 2).map((row) => row.requested)).toEqual([
      'core',
      'compatibility',
    ])
    if (test.info().project.name === 'webgpu') expect(report.supported).toBe(true)
    if (!report.supported) {
      expect(report.attempts.map((row) => row.status)).toEqual(['unavailable', 'unavailable'])
      continue
    }
    expect(report.recovered).toBe(true)
    expect(report.attempts).toHaveLength(3)
    expect(report.attempts[2]!.status).toBe('passed')
    for (const result of report.attempts) {
      expect(result.status).not.toBe('failed')
      if (result.status === 'passed') {
        expect(result.lossReason).toBe('destroyed')
        expect(result.readback).toEqual({
          pixels: 32,
          visiblePixels: 16,
          pickedId: 17,
          depth: 0.25,
          stencil: 90,
        })
      }
    }
  }
})
