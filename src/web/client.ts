import type { Request, Response } from './operations'
import type { Origin } from '../io/source'
import type { AssetPackage } from '../assets'

export function createPackageWorker() {
  return new Worker(new URL('./package.worker.ts', import.meta.url), { type: 'module' })
}

export async function verifySource(
  source: Pick<AssetPackage, 'size' | 'token' | 'digest'>,
  file: Blob,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const { size, token, digest } = source
  if (file.size !== size) throw new Error('Size mismatch for ' + token)
  const result = await run({ kind: 'digest', file }, signal)
  signal.throwIfAborted()
  if (result.digest !== digest) throw new Error('SHA-256 mismatch for ' + token)
}

interface IdleReader extends Origin {
  worker: Worker
  release: () => void
  detach: () => void
}

let idle: IdleReader | undefined

// Keep at most one warm module and Wasm arena for navigation within the same
// archive. No job, response, Blob, or inspection window belongs to the pool.
function retain(worker: Worker, { token, version, size }: Origin) {
  idle?.release()
  function release() {
    if (idle?.release !== release) return
    detach()
    worker.terminate()
  }
  const timer = setTimeout(release, 30_000)
  function detach() {
    clearTimeout(timer)
    window.removeEventListener('pagehide', release)
    idle = undefined
  }
  worker.onmessage = worker.onerror = worker.onmessageerror = release
  window.addEventListener('pagehide', release, { once: true })
  idle = { worker, token, version, size, release, detach }
}

/** One bounded job exclusively owns its worker. Abort also stops synchronous parsing. */
export async function run<K extends Request['kind']>(
  request: Request & { kind: K },
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const source =
    'source' in request &&
    request.kind !== 'open' &&
    request.kind !== 'copy' &&
    request.kind !== 'editRoutes'
      ? request.source
      : undefined
  const reuse =
    source &&
    idle &&
    source.token === idle.token &&
    source.version === idle.version &&
    source.size === idle.size
      ? idle
      : undefined
  const worker =
    reuse?.worker ?? new Worker(new URL('./file.worker.ts', import.meta.url), { type: 'module' })
  reuse?.detach()
  let next: Origin | undefined
  let abort: () => void
  try {
    return await new Promise<Extract<Response, { kind: K }>>((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      worker.onmessage = ({ data }: MessageEvent<Response>) => {
        if (signal.aborted) abort()
        else if (data.kind === 'error') reject(new Error(data.message))
        else if (data.kind !== request.kind) reject(new Error('Unexpected worker response'))
        else {
          if ('asset' in data) {
            if (
              data.asset.format === 'pmx' ||
              data.asset.format === 'unity' ||
              data.asset.format === 'zip' ||
              data.asset.format === 'vrm'
            )
              next = data.asset.source
          } else if (reuse || request.kind !== 'read') next = source
          resolve(data as Extract<Response, { kind: K }>)
        }
      }
      worker.onerror = (event) =>
        reject(new Error(event.message || 'Unable to start the file worker.'))
      worker.onmessageerror = () => reject(new Error('Unable to receive the file data.'))
      worker.postMessage(request)
    })
  } finally {
    signal.removeEventListener('abort', abort!)
    if (next && !signal.aborted) retain(worker, next)
    else worker.terminate()
  }
}

export function copyName(name: string, format: string) {
  const suffix =
    format === 'unity'
      ? (name.match(/\.(unity3d|bundle|assetbundle)$/i)?.[1] ?? 'unity3d')
      : format === 'zip'
        ? /\.zipmod$/i.test(name)
          ? 'zipmod'
          : 'zip'
        : format === 'pmx' || format === 'vrma' || format === 'vrm' || format === 'vmd'
          ? format
          : format === 'timeline'
            ? 'xml'
            : 'png'
  const base =
    name
      .replace(/\.[^.]*$/, '')
      .replace(/[\\/:*?"<>|]/g, '-')
      .trim() || 'Katsu'
  return base + '.copy.' + suffix
}

export function download(copy: Blob, name: string) {
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(copy)
  document.body.append(link)
  try {
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  }
}
