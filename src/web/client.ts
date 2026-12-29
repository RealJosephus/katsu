import type { Request, Response } from './operations'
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

/** One bounded job owns its worker. Termination also cancels synchronous parsing. */
export async function run<K extends Request['kind']>(
  request: Request & { kind: K },
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const worker = new Worker(new URL('./file.worker.ts', import.meta.url), { type: 'module' })
  let abort: () => void
  try {
    return await new Promise<Extract<Response, { kind: K }>>((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      worker.onmessage = ({ data }: MessageEvent<Response>) => {
        if (signal.aborted) abort()
        else if (data.kind === 'error') reject(new Error(data.message))
        else if (data.kind !== request.kind) reject(new Error('Unexpected worker response'))
        else resolve(data as Extract<Response, { kind: K }>)
      }
      worker.onerror = (event) =>
        reject(new Error(event.message || 'Unable to start the file worker.'))
      worker.onmessageerror = () => reject(new Error('Unable to receive the file data.'))
      worker.postMessage(request)
    })
  } finally {
    signal.removeEventListener('abort', abort!)
    worker.terminate()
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
        : format === 'vrma' || format === 'vmd'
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
