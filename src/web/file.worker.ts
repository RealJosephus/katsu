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
    if (response.kind === 'makerFaceTemplate' || response.kind === 'makerBodyTemplate') {
      worker.postMessage(response, [response.template.paintMask.image.pixels.buffer])
      return
    }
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
    if (response.kind === 'makerHeadRig' || response.kind === 'makerBodyTongue') {
      const skin = response.kind === 'makerHeadRig' ? response.head : response.tongue
      // Face targets share their positions and blend shapes with the skinned parts.
      const transfers = new Set(sceneTransfers(skin))
      if (response.kind === 'makerBodyTongue' && response.skin) {
        for (const buffer of sceneTransfers(response.skin)) transfers.add(buffer)
        const normals = response.skin.normals
        if (normals) {
          transfers.add(normals.min.buffer)
          transfers.add(normals.max.buffer)
        }
      }
      if (response.kind === 'makerHeadRig')
        for (const keys of response.head.curves.tracks.values())
          if (keys.buffer instanceof ArrayBuffer) transfers.add(keys.buffer)
      const body = response.kind === 'makerBodyTongue' ? response.skin : undefined
      for (const materials of [skin.materials, body?.materials]) {
        if (!materials) continue
        for (const slots of materials.values())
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
