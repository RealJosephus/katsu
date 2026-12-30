import { afterEach, expect, it, vi } from 'vitest'
import { runGpuProbe, runGpuSession, type GpuState } from '../../src/gpu/probe'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('does not request an adapter outside a secure context', async () => {
  const requestAdapter = vi.fn()
  vi.stubGlobal('navigator', { gpu: { requestAdapter } })
  vi.stubGlobal('isSecureContext', false)
  const report = await runGpuProbe()
  expect(requestAdapter).not.toHaveBeenCalled()
  expect(report.supported).toBe(false)
  expect(report.attempts[0]?.message).toContain('secure context')
})

it('reports a missing API without attempting a rebuild', async () => {
  vi.stubGlobal('navigator', {})
  const report = await runGpuProbe()
  expect(report.supported).toBe(false)
  expect(report.recovered).toBe(false)
  expect(report.attempts.map(({ status }) => status)).toEqual(['unavailable', 'unavailable'])
})

it('tries compatibility after device creation fails and keeps both diagnostics', async () => {
  const requestAdapter = vi
    .fn()
    .mockResolvedValueOnce({
      features: new Set(),
      requestDevice: async () => {
        throw new Error('device creation failed')
      },
    })
    .mockResolvedValueOnce(null)
  vi.stubGlobal('navigator', { gpu: { requestAdapter } })
  const states: GpuState[] = []
  await runGpuSession((state) => states.push(state), new AbortController().signal)
  expect(requestAdapter.mock.calls).toEqual([
    [{ featureLevel: 'core' }],
    [{ featureLevel: 'compatibility' }],
  ])
  expect(states).toMatchObject([
    {
      status: 'unavailable',
      attempts: [
        { generation: 1, status: 'failed', message: 'device creation failed' },
        { generation: 2, status: 'unavailable' },
      ],
    },
  ])
})

it('stops stalled adapter requests without publishing a usable device', async () => {
  vi.useFakeTimers()
  const requestAdapter = () => new Promise<never>(() => {})
  vi.stubGlobal('navigator', { gpu: { requestAdapter } })
  const pending = runGpuProbe()
  await vi.runAllTimersAsync()
  const report = await pending
  expect(report.supported).toBe(false)
  expect(report.attempts.map(({ status }) => status)).toEqual(['failed', 'failed'])
  for (const attempt of report.attempts) expect(attempt.message).toContain('timed out')
})

it('cancels a pending session and destroys a late device without publishing it', async () => {
  const scope = new AbortController()
  let release!: (device: { destroy: () => void }) => void
  const device = new Promise((resolve) => {
    release = resolve
  })
  const requestDevice = vi.fn(() => device)
  const requestAdapter = async () => ({
    features: new Set(['texture-compression-bc']),
    requestDevice,
  })
  vi.stubGlobal('navigator', { gpu: { requestAdapter } })
  const change = vi.fn()
  const pending = runGpuSession(change, scope.signal)
  await Promise.resolve()
  expect(requestDevice).toHaveBeenCalledOnce()
  expect(requestDevice).toHaveBeenCalledWith({ requiredFeatures: ['texture-compression-bc'] })
  scope.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  const destroy = vi.fn()
  release({ destroy })
  await Promise.resolve()
  expect(destroy).toHaveBeenCalledOnce()
  expect(change).not.toHaveBeenCalled()
})
