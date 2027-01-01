import { encode } from '@msgpack/msgpack'

export const resolverId = 'com.bepis.sideloader.universalautoresolver'

export function reference(overrides: Record<string, unknown> = {}) {
  return encode(
    {
      ModID: 'sample.fabric',
      CategoryNo: 430,
      Property: 'outfit5.ChaFileClothes.ClothesTopPattern0',
      Slot: 37,
      LocalSlot: 100000432,
      ...overrides,
    },
    { ignoreUndefined: true },
  )
}

export function resolverBytes(info: readonly Uint8Array[], version = 0) {
  return encode({
    other: [1, { info: [reference({ Slot: 21 })] }],
    [resolverId]: [version, { extra: { info: [reference()] }, info }],
  })
}
