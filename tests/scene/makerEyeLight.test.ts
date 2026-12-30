import { describe, expect, it } from 'vitest'
import {
  createEyeLighting,
  makerAnisotropy,
  type MakerEyeEnvironment,
} from '../../src/scene/makerEyeLight'

const environment: MakerEyeEnvironment = {
  ambientShadow: [0.25, 0.75, 0, 0.5],
  rampST: [1, 1, 0, 0],
  rampAnisotropy: 8,
  ramp: {
    format: 'rgba8',
    width: 1,
    height: 1,
    repeat: false,
    srgb: false,
    pixels: Uint8Array.of(0, 0, 0, 255),
  },
}

describe('Maker eye lighting', () => {
  it('resolves quality overrides without enabling opted-out textures', () => {
    const levels = [0, 1, 2, 4, 8, 12, 16]
    expect(levels.map((v) => makerAnisotropy(v, 'disabled'))).toEqual([1, 1, 1, 1, 1, 1, 1])
    expect(levels.map((v) => makerAnisotropy(v, 'enabled'))).toEqual([1, 1, 2, 4, 8, 12, 16])
    expect(levels.map((v) => makerAnisotropy(v, 'forced'))).toEqual([1, 8, 8, 8, 8, 12, 16])
    for (const v of [-1, 1.5, 17, NaN]) expect(() => makerAnisotropy(v, 'forced')).toThrow()
  })

  it('applies the signed ambient adjustment before the material overlay', () => {
    const lighting = createEyeLighting(environment)
    expect(lighting.tint([0.25, 0.75, 0.5])).toEqual([0.3125, 0.9375, 0.5])
    const dark = createEyeLighting({ ...environment, ambientShadow: [0.25, 0.75, 0, -0.5] })
    expect(dark.tint([0.25, 0.75, 0.5])).toEqual([0.0625, 0.6875, 0])
    expect(dark.tint([-1, 0.5, 2])).toEqual([0, 0.375, 1])
  })

  it('preserves HDR gain and the ambient floor even with the light excluded', () => {
    const lighting = createEyeLighting(environment)
    expect(lighting.frame({ toLight: [0, -3, 4], color: [2, 0.25, 1] })).toEqual({
      direction: [0, -0.6, 0.8],
      gain: [1.6, 0.75, 1],
    })
    expect(lighting.frame(null)).toEqual({ direction: [0, 0, 0], gain: [0.4, 0.75, 0.4] })
  })

  it('rejects invalid scene and material bindings', () => {
    for (const flags of [{ srgb: true }, { repeat: true }, { mipCount: 2 }]) {
      expect(() =>
        createEyeLighting({ ...environment, ramp: { ...environment.ramp, ...flags } }),
      ).toThrow(/ramp/)
    }
    expect(() => createEyeLighting({ ...environment, rampST: [1, 0, Infinity, 0] })).toThrow(/ramp/)
    for (const rampAnisotropy of [0, 1.5, 17]) {
      expect(() => createEyeLighting({ ...environment, rampAnisotropy })).toThrow(/anisotropy/)
    }
    const lighting = createEyeLighting(environment)
    expect(() => lighting.tint([0, NaN, 1])).toThrow(/tint/)
    expect(() => lighting.frame({ toLight: [0, 0, 0], color: [0, 0, 0] })).toThrow(/light/)
    expect(() => lighting.frame({ toLight: [0, 0, 1], color: [-1, 0, 0] })).toThrow(/light/)
    expect(() => lighting.frame({ toLight: [0, 1e40, 0], color: [1, 1, 1] })).toThrow(/direction/)
  })
})
