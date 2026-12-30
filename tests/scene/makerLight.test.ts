import { expect, it } from 'vitest'
import {
  initialMakerCamera,
  makerCameraPosition,
  makerDrag,
  makerZoom,
} from '../../src/scene/makerCamera'
import { createMakerLight } from '../../src/scene/makerLight'

const front = { pitch: 0, yaw: 0 }

it('invalidates the preview only after a new local orientation is available', () => {
  const updates: number[][] = []
  const light = createMakerLight(() => {
    updates.push([light.x, light.y, ...light.frame(front).toLight])
  })
  light.reset()
  light.set('x', 0.5)
  light.set('y', 0.75)
  light.set('y', 0.75 + Number.EPSILON)
  expect(() => light.set('x', -1)).toThrow()
  light.frame({ pitch: 36, yaw: 12 })
  expect(updates).toHaveLength(1)
  expect(updates[0]).toEqual([0.5, 0.75, ...light.frame(front).toLight])
  light.set('x', 0.25)
  light.reset()
  light.reset()
  expect(updates).toHaveLength(3)
  expect(updates[1]!.slice(0, 2)).toEqual([0.25, 0.75])
  expect(updates[2]).toEqual([0.5, 0.5, ...createMakerLight().frame(front).toLight])
})

it('points toward the camera after reset even beyond the pitch poles', () => {
  const light = createMakerLight()
  light.set('x', 0.125)
  light.set('y', 0.375)
  light.reset()
  expect([light.x, light.y]).toEqual([0.5, 0.5])
  for (const pitch of [-147, 0, 90, 237]) {
    const camera = { ...initialMakerCamera, pitch, yaw: -116, distance: 1 }
    const frame = light.frame(camera)
    const eye = makerCameraPosition(camera)
    expect(frame.local).toEqual([0, 0, 0, 1])
    for (const i of [0, 1, 2] as const) {
      expect(frame.toLight[i]).toBeCloseTo(eye[i] - camera.target[i], 6)
      expect(frame.forward[i]).toBe(-frame.toLight[i])
    }
    expect(light.frame(makerZoom(makerDrag(camera, 4, 17, -210), 11))).toEqual(frame)
  }
})

it('applies local yaw before the camera turn and preserves the offset during navigation', () => {
  const light = createMakerLight()
  light.set('y', 0.75)
  const frame = light.frame(front)
  expect(frame.forward[0]).toBeCloseTo(1, 6)
  expect(frame.forward[2]).toBeCloseTo(0, 6)
  const rotated = light.frame({ pitch: 60, yaw: 90 })
  expect(rotated.forward[2]).toBeCloseTo(-1, 6)
  expect(rotated.forward[1]).toBeCloseTo(0, 6)
  expect(rotated.local).toBe(frame.local)
  expect(light.frame({ pitch: 780, yaw: -630 })).toEqual(rotated)
  expect(createMakerLight().frame(front).forward).toEqual([0, 0, 1])
})

it('maps the full vertical slider to signed 89 degree elevations', () => {
  const light = createMakerLight()
  for (const x of [0, 0.125, 0.5, 0.75, 1]) {
    light.set('x', x)
    const ray = light.frame(front).forward
    const angle = ((x - 0.5) * 178 * Math.PI) / 180
    expect(ray[0]).toBeCloseTo(0, 6)
    expect(ray[1]).toBeCloseTo(-Math.sin(angle), 6)
    expect(ray[2]).toBeCloseTo(Math.cos(angle), 6)
  }
})

it('rereads the untouched axis for each horizontal edit, including consecutive sweeps', () => {
  for (const x of [0, 1]) {
    const light = createMakerLight()
    light.set('x', x)
    for (let i = 0; i < 2048; i++) {
      const y = 1 - Math.abs(1 - (i % 256) / 128)
      light.set('y', y)
    }
    const frame = light.frame(front)
    expect(light.x).toBe(x)
    expect(light.y).toBe(1 / 128)
    expect(frame.forward[2]).toBeCloseTo(x ? -0.00992287 : -0.01018902, 6)
    light.set('x', x)
    light.set('y', light.y + 1e-12)
    expect(light.frame(front).local).toBe(frame.local)
  }
})

it('recovers the horizontal direction when moving away from a vertical light', () => {
  const light = createMakerLight()
  light.set('x', 0)
  for (let i = 0; i < 4608; i++) {
    const value = Math.fround(i * Math.fround(0.0125))
    light.set('y', 1 - Math.abs(1 - (value % 2)))
  }
  expect(light.frame(front).forward[1]).toBeCloseTo(1, 6)
  const angle = (light.y - 0.5) * 2 * Math.PI
  light.set('x', 0.5)
  const direction = light.frame(front).forward
  expect(direction[0]).toBeCloseTo(Math.sin(angle), 6)
  expect(direction[2]).toBeCloseTo(Math.cos(angle), 6)
})

it('rejects invalid input without changing the last local direction', () => {
  const light = createMakerLight()
  light.set('x', 0.3)
  const before = light.frame(front)
  for (const value of [-0.001, 1.001, Infinity, NaN]) {
    expect(() => light.set('y', value)).toThrow(RangeError)
  }
  expect(() => light.set('z' as 'y', 0.3)).toThrow(RangeError)
  expect(() => light.frame({ pitch: 0, yaw: NaN })).toThrow(RangeError)
  expect(light.frame(front)).toEqual(before)
})
