import type { MakerSkinSource } from '../scene/makerSkinBase'
import { checkVector } from './skinInput'
import { black, createBasePainter, white } from './makerBase'
import shader from './makerSkinBase.wgsl?raw'

const identity = [1, 1, 0, 0] as const
const zero = [0, 0, 0, 0] as const

function parameters(source: MakerSkinSource) {
  const { main, mask, paintMask, primary, secondary, paints } = source
  if (!main?.image || paints.length !== 2) throw new Error('Invalid Maker skin base layers')
  const face = source.kind === 'face'
  const [first, second] = paints
  const cheek = face ? source.cheek : source.tan
  const lip = face ? source.lip : undefined
  const mole = face ? source.mole : undefined
  const maps = [main, mask, paintMask, first, second, cheek, lip, mole]
  if (maps.some((map) => map && (!map.image || map.scaleOffset.length !== 4)))
    throw new Error('Invalid Maker skin base maps')
  const vectors = [
    primary,
    secondary,
    first?.color ?? zero,
    second?.color ?? zero,
    face ? (source.cheek?.color ?? zero) : source.tanColor,
    face ? (lip?.color ?? zero) : source.nailColor,
    mole?.color ?? zero,
    first?.placement ?? zero,
    second?.placement ?? zero,
    face ? (source.cheek?.adjustment ?? zero) : zero,
    lip?.adjustment ?? zero,
    mole ? [...mole.offset, 0, mole.size] : zero,
    ...maps.map((map) => map?.scaleOffset ?? identity),
  ]
  if (vectors.some((v) => v.length !== 4)) throw new Error('Invalid Maker skin base vector')
  const data = Float32Array.from(vectors.flat())
  checkVector(data, 80, 'skin base parameters')
  const images = [
    main.image,
    mask?.image ?? (face ? white : black),
    paintMask?.image ?? white,
    first?.image ?? black,
    second?.image ?? black,
    cheek?.image ?? (face ? black : white),
    lip?.image ?? black,
    mole?.image ?? black,
  ]
  return { data, images }
}

export function createSkinPainter(device: GPUDevice) {
  return createBasePainter<MakerSkinSource>(device, {
    label: 'skin base',
    shader,
    kinds: ['face', 'body'],
    maps: 8,
    uniformSize: 320,
    dimensions: ({ size }) => [size, size],
    parameters,
  })
}
