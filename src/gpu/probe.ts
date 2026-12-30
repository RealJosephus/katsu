import { drawProbe } from './draw'
import type { ProbeReadback } from './readback'

const levels = ['core', 'compatibility'] as const
type Level = (typeof levels)[number]

function limits(device: GPUDevice) {
  const l = device.limits
  return {
    maxStorageBuffersInVertexStage: l.maxStorageBuffersInVertexStage ?? null,
    maxStorageBuffersPerShaderStage: l.maxStorageBuffersPerShaderStage,
    maxUniformBufferBindingSize: l.maxUniformBufferBindingSize,
    maxStorageBufferBindingSize: l.maxStorageBufferBindingSize,
    maxComputeInvocationsPerWorkgroup: l.maxComputeInvocationsPerWorkgroup,
    maxColorAttachments: l.maxColorAttachments,
    maxBufferSize: l.maxBufferSize,
    maxTextureDimension2D: l.maxTextureDimension2D,
    maxSampledTexturesPerShaderStage: l.maxSampledTexturesPerShaderStage,
  }
}

export interface GpuAttempt {
  readonly requested: Level
  readonly generation: number
  readonly status: 'passed' | 'unavailable' | 'failed'
  readonly message: string
  readonly actual?: Level | 'unconfirmed'
  readonly vendor?: string
  readonly fallback?: boolean
  readonly limits?: ReturnType<typeof limits>
  readonly readback?: ProbeReadback
  readonly lossReason?: GPUDeviceLostReason
}

export interface GpuReport {
  readonly supported: boolean
  readonly recovered: boolean
  readonly attempts: readonly GpuAttempt[]
}

export interface GpuLease {
  readonly device: GPUDevice
  readonly generation: number
  /** Check after every asynchronous upload or readback, before publishing its result. */
  readonly signal: AbortSignal
}

interface CheckedDevice {
  readonly attempt: GpuAttempt
  readonly lease?: GpuLease
}

function cancellable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
    operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

function explain(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

async function checkDevice(
  requested: Level,
  generation: number,
  owner: AbortSignal,
): Promise<CheckedDevice> {
  owner.throwIfAborted()
  const lifetime = new AbortController()
  const signal = AbortSignal.any([owner, lifetime.signal])
  const timer = setTimeout(
    () => lifetime.abort(new Error('WebGPU initialization timed out.')),
    20_000,
  )
  let facts: Omit<GpuAttempt, 'status' | 'message'> = { requested, generation }
  const unavailable = (message: string): CheckedDevice => ({
    attempt: { ...facts, status: 'unavailable', message },
  })

  async function open(): Promise<CheckedDevice> {
    if (globalThis.isSecureContext === false)
      return unavailable('WebGPU requires a secure context.')
    const gpu = globalThis.navigator?.gpu
    if (!gpu) return unavailable('WebGPU is unavailable in this environment.')
    const adapter = await gpu.requestAdapter({ featureLevel: requested })
    signal.throwIfAborted()
    if (!adapter) return unavailable('No WebGPU adapter was returned.')
    const device = await adapter.requestDevice({
      requiredFeatures: adapter.features.has('texture-compression-bc')
        ? ['texture-compression-bc']
        : [],
    })
    // Neither request can be cancelled by the browser. Release a device that arrived late.
    if (signal.aborted) {
      device.destroy()
      signal.throwIfAborted()
    }
    const destroy = () => device.destroy()
    signal.addEventListener('abort', destroy, { once: true })
    void device.lost.then((info) => {
      signal.removeEventListener('abort', destroy)
      lifetime.abort(new Error(`Device lost (${info.reason}): ${info.message}`))
    })

    const granted = limits(device)
    const actual = device.features.has('core-features-and-limits')
      ? 'core'
      : granted.maxStorageBuffersInVertexStage === 0
        ? 'compatibility'
        : 'unconfirmed'
    facts = {
      ...facts,
      actual,
      limits: granted,
      vendor: adapter.info?.vendor ?? '',
      ...(adapter.info?.isFallbackAdapter !== undefined && {
        fallback: adapter.info.isFallbackAdapter,
      }),
    }
    const readback = await drawProbe(device, signal)
    signal.throwIfAborted()
    const message =
      requested === 'compatibility' && actual !== requested
        ? 'Readback passed. Compatibility limits were not confirmed.'
        : 'Compute, indirect drawing, picking, depth and stencil passed.'
    return {
      attempt: { ...facts, status: 'passed', message, readback },
      lease: { device, generation, signal },
    }
  }

  try {
    return await cancellable(open(), signal)
  } catch (error) {
    lifetime.abort(error)
    owner.throwIfAborted()
    return { attempt: { ...facts, status: 'failed', message: explain(error) } }
  } finally {
    clearTimeout(timer)
  }
}

/** Diagnostic sessions never take ownership of the editor's working device. */
export async function runGpuProbe(signal = new AbortController().signal): Promise<GpuReport> {
  const attempts: GpuAttempt[] = []
  async function exercise(level: Level) {
    const { attempt, lease } = await checkDevice(level, attempts.length + 1, signal)
    if (!lease) return attempt
    lease.device.destroy()
    try {
      const { reason } = await cancellable(
        lease.device.lost,
        AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
      )
      signal.throwIfAborted()
      if (reason !== 'destroyed' || !lease.signal.aborted) {
        return {
          ...attempt,
          status: 'failed',
          message: 'Unexpected device loss.',
          lossReason: reason,
        } as const
      }
      return { ...attempt, lossReason: reason }
    } catch (error) {
      signal.throwIfAborted()
      return { ...attempt, status: 'failed', message: explain(error) } as const
    }
  }
  for (const level of levels) attempts.push(await exercise(level))
  // Prefer testing recovery under the more restrictive limits.
  const previous = attempts.findLast((attempt) => attempt.status === 'passed')
  if (!previous) return { supported: false, recovered: false, attempts }
  const rebuilt = await exercise(previous.requested)
  attempts.push(rebuilt)
  return { supported: true, recovered: rebuilt.status === 'passed', attempts }
}

export type GpuState =
  | { status: 'ready'; lease: GpuLease; attempts: readonly GpuAttempt[] }
  | { status: 'lost'; generation: number; reason: GPUDeviceLostReason }
  | { status: 'unavailable'; attempts: readonly GpuAttempt[] }

/**
 * Keep only the first working level. A loss invalidates the lease before the
 * next device is requested. Stop after a second loss until the caller retries.
 */
export async function runGpuSession(onChange: (state: GpuState) => void, signal: AbortSignal) {
  let generation = 0
  for (let recovery = 0; recovery < 2; recovery++) {
    const attempts: GpuAttempt[] = []
    let active: GpuLease | undefined
    for (const level of levels) {
      const { attempt, lease } = await checkDevice(level, ++generation, signal)
      attempts.push(attempt)
      if (lease) {
        active = lease
        break
      }
    }
    signal.throwIfAborted()
    if (!active) {
      onChange({ status: 'unavailable', attempts })
      return
    }
    try {
      if (!active.signal.aborted) onChange({ status: 'ready', lease: active, attempts })
      const loss = await cancellable(active.device.lost, signal)
      signal.throwIfAborted()
      onChange({ status: 'lost', generation, reason: loss.reason })
    } finally {
      active.device.destroy()
    }
  }
}
