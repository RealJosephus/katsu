import { execute, type Request, type Response } from './operations'
import { sceneTransfers } from '../scene/unity'
import { vrmTransfers } from '../scene/vrm'

const worker = self as unknown as {
  postMessage(message: Response, transfer?: Transferable[]): void
  onmessage: (event: MessageEvent<Request>) => void
}
worker.onmessage = async ({ data }) => {
  try {
    const response = await execute(data)
    if (response.kind === 'avatarGeometry') {
      worker.postMessage(response, vrmTransfers(response.scene))
      return
    }
    if (response.kind === 'geometry') {
      worker.postMessage(response, sceneTransfers(response.scene))
      return
    }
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
