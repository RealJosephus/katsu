import {
  clearPackageSearch,
  scanPackages,
  type PackageInput,
  type PackageReport,
} from '../assets/catalog'

export type PackageRequest =
  { kind: 'index'; files: PackageInput[] } | { kind: 'clear' } | { kind: 'stop' }
export type PackageMessage =
  | { kind: 'progress'; done: number }
  | { kind: 'report'; report: PackageReport }
  | { kind: 'error'; message: string }

const worker = self as unknown as {
  postMessage(message: PackageMessage): void
  onmessage: (event: MessageEvent<PackageRequest>) => void
}
const control = new AbortController()
worker.onmessage = async ({ data }) => {
  if (data.kind === 'stop') {
    control.abort()
    return
  }
  try {
    const report =
      data.kind === 'clear'
        ? await clearPackageSearch(control.signal)
        : await scanPackages(data.files, control.signal, (done) =>
            worker.postMessage({ kind: 'progress', done }),
          )
    worker.postMessage({ kind: 'report', report })
  } catch (error) {
    worker.postMessage({
      kind: 'error',
      message: control.signal.aborted
        ? 'Package indexing cancelled.'
        : error instanceof Error
          ? error.message
          : String(error),
    })
  }
}
