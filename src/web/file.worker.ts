import { execute, type Request, type Response } from './operations'

const worker = self as unknown as {
  postMessage(message: Response, transfer?: Transferable[]): void
  onmessage: (event: MessageEvent<Request>) => void
}
worker.onmessage = async ({ data }) => {
  try {
    const response = await execute(data)
    const bytes =
      response.kind === 'read' || response.kind === 'logical'
        ? response.bytes
        : 'asset' in response
          ? response.asset.inspection?.bytes
          : undefined
    worker.postMessage(response, bytes ? [bytes.buffer] : [])
  } catch (error) {
    worker.postMessage({
      kind: 'error',
      message: error instanceof Error ? error.message : String(error),
    })
  }
}
