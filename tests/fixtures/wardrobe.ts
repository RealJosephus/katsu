import { encode } from '@msgpack/msgpack'
import { sampleCard, sampleCoordinate } from './kk'

const rgba = [0.125, 0.25, 0.375, 0.5]
const moves = Array.from({ length: 6 }, (_, i) => [i + 0.25, -i - 0.125, 0.5])
const dye = {
  pattern: 37,
  baseColor: rgba,
  patternColor: [...rgba].reverse(),
  tiling: [0.375, 0.625],
}
const pack = (value: unknown) => encode(value, { forceFloat32: true })

export function wardrobeCoordinate(
  index: number,
  overrides: {
    transforms?: boolean
    clothes?: Record<string, unknown>
    item?: Record<string, unknown>
    makeup?: Record<string, unknown>
  } = {},
) {
  const older = index === 1
  const color = overrides.transforms ? { ...dye, offset: [0.125, -0.75], rotate: 0.375 } : dye
  const clothes = pack({
    parts: Array.from({ length: 9 }, (_, i) => ({
      id: index * 100 + i,
      colorInfo: [color, color, { ...color, pattern: 200 }, color],
      emblemeId: 7,
      ...(!older && { emblemeId2: 12, sleevesType: 1, hideOpt: [true, false] }),
    })),
    subPartsId: [7, 0, 0x7fffffff],
    hideBraOpt: [false, true],
    hideShortsOpt: [true, false],
    version: overrides.transforms ? '0.0.2' : '0.0.1',
    ...overrides.clothes,
  })
  const accessories = pack({
    version: '0.0.2',
    parts: Array.from({ length: 20 }, (_, i) => ({
      type: i === 1 ? -1 : 121,
      id: i === 1 ? -1 : 0x10000 + i,
      parentKey: 'mount' + i,
      addMove: [2, 3, moves],
      color: [rgba, rgba, rgba, rgba],
      hideCategory: 1,
      ...(!older && { noShake: false }),
      nested: { id: 33, noShake: true },
      ...(i === 19 && overrides.item),
    })),
  })
  const makeup = pack({
    version: '0.0.0',
    eyeshadowId: 27,
    eyeshadowColor: rgba,
    cheekId: 4,
    cheekColor: rgba,
    lipId: 19,
    lipColor: rgba,
    paintId: [2, 11],
    paintColor: [rgba, rgba],
    paintLayout: [rgba, [...rgba].reverse()],
    ...overrides.makeup,
  })
  return sampleCoordinate(false, clothes, accessories, index % 2 === 0, makeup)
}

export function wardrobeCard(
  options: {
    face?: Record<string, unknown>
    status?: Record<string, unknown>
    outfit?: Uint8Array
    extension?: Uint8Array
    count?: number
    transforms?: boolean
    edition?: 'KK' | 'KK SP' | 'KKS'
  } = {},
) {
  const status = encode({
    version: '0.0.0',
    coordinateType: 5,
    shoesType: 1,
    clothesState: Uint8Array.of(0, 1, 2, 3, 0, 1, 2, 3, 0),
    showAccessory: Array.from({ length: 512 }, (_, i) => i % 2 === 1),
    ...options.status,
  })
  const sets: Uint8Array[] = Array.from({ length: options.count ?? 7 }, (_, i) =>
    wardrobeCoordinate(i, { transforms: !!options.transforms }),
  )
  if (options.outfit) sets[sets.length - 1] = options.outfit
  return sampleCard(
    options.edition,
    false,
    status,
    options.face,
    undefined,
    sets,
    options.extension,
  )
}
