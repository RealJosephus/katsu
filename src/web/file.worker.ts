import { execute, type Request, type Response } from './operations'
import { sceneTransfers } from '../scene/unity'
import { linearTransfers } from '../scene/geometry'
import { faceTransfers } from '../assets/makerFace'

const worker = self as unknown as {
  postMessage(message: Response, transfer?: Transferable[]): void
  onmessage: (event: MessageEvent<Request>) => void
}
worker.onmessage = async ({ data }) => {
  try {
    const response = await execute(data)
    if (response.kind === 'makerWardrobeTexture' || response.kind === 'makerMaterialTexture') {
      worker.postMessage(response, [response.object.texture.pixels.buffer])
      return
    }
    if (response.kind === 'makerEyes' || response.kind === 'makerTextures') {
      worker.postMessage(
        response,
        Array.from(response.textures.values(), (image) => image.pixels.buffer),
      )
      return
    }
    if (response.kind === 'makerHeadRig') {
      const tracks = Array.from(response.head.curves.tracks.values(), (keys) => keys.buffer)
      // Face targets share their positions and blend shapes with the skinned parts.
      const transfers = new Set([...sceneTransfers(response.head), ...tracks])
      if (response.head.materials) {
        for (const slots of response.head.materials.values())
          for (const { images } of slots)
            for (const image of images) if (image) transfers.add(image.texture.pixels.buffer)
      }
      worker.postMessage(response, [...transfers])
      return
    }
    if (response.kind === 'makerFace') {
      worker.postMessage(response, faceTransfers(response.face))
      return
    }
    if (response.kind === 'makerSkin') {
      worker.postMessage(
        response,
        Array.from(response.skin.values(), ({ rgba }) => rgba.buffer),
      )
      return
    }
    if (response.kind === 'avatarGeometry' || response.kind === 'modelGeometry') {
      worker.postMessage(response, linearTransfers(response.scene))
      return
    }
    if (response.kind === 'geometry' || response.kind === 'makerWardrobePrefab') {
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
