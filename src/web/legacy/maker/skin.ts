import type { CSSProperties } from 'react'
import type { MakerSkin } from '../../../assets/makerSkin'

/** All images are scoped to this mount. Nothing is written to storage. */
export function skinProperties(skin: MakerSkin): CSSProperties {
  const values: Record<string, string> = {}
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Unable to prepare Maker textures')
  for (const [name, { rgba, width, height }] of skin) {
    canvas.width = width
    canvas.height = height
    context.putImageData(new ImageData(rgba, width, height), 0, 0)
    values['--kk-' + name] = 'url("' + canvas.toDataURL() + '")'
  }
  return values
}
