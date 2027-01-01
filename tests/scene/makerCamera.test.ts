import { describe, expect, it } from 'vitest'
import {
  initialMakerCamera as base,
  makerCameraPosition,
  makerClip,
  makerDrag,
  makerFrustum,
  makerZoom,
} from '../../src/scene/makerCamera'
import type { Point } from '../../src/scene/camera'

function project(p: Point) {
  const m = makerClip(base)
  const v = [0, 1, 2, 3].map((i) => p[0] * m[i]! + p[1] * m[i + 4]! + p[2] * m[i + 8]! + m[i + 12]!)
  return v.slice(0, 3).map((n) => n / v[3]!)
}
describe('Maker character camera', () => {
  it('frames the target in a 6:5 viewport with WebGPU near and far depth', () => {
    const [x, y, z] = project(base.target)
    expect(x).toBeCloseTo(0, 6)
    expect(y).toBeCloseTo(0, 6)
    expect(z).toBeCloseTo(0.995248, 5)
    expect(project([0, base.target[1], base.distance - base.near])[2]).toBeCloseTo(0, 4)
    expect(project([0, base.target[1], base.distance - base.far])[2]).toBeCloseTo(1, 5)
    const radius = base.distance * Math.tan((base.fov * Math.PI) / 360)
    expect(project([-radius * 1.2, base.target[1], 0])[0]).toBeCloseTo(1, 5)
    expect(project([0, base.target[1] + radius, 0])[1]).toBeCloseTo(1, 5)
    expect(() => makerClip({ ...base, far: base.near })).toThrow()
    expect(() => makerClip({ ...base, yaw: NaN })).toThrow()
  })
  it('keeps pitch beyond the poles and wraps signed whole turns', () => {
    expect(makerDrag(base, 0, 20, 20)).toBe(base)
    expect(makerDrag(base, 1, -10000, 10000)).toMatchObject({ pitch: 200, yaw: -20 })
    const turn = makerDrag(base, 1, 225, 550)
    expect(turn).toMatchObject({ pitch: 110, yaw: 225 })
    expect(makerDrag(turn, 5, 40, -60)).toEqual(makerDrag(turn, 1, 40, -60))
    expect(() => makerDrag(base, 1, NaN, 0)).toThrow()
  })
  it('keeps contact with all six clip planes, using zero for near depth', () => {
    const visible = makerFrustum(Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1))
    const extent: Point = [0.25, 0.5, 0.125]
    for (const sign of [-1, 1]) {
      for (const outside of [0, 0.001]) {
        const x = sign * (1.25 + outside)
        const y = sign * (1.5 + outside)
        const z = (sign > 0 ? 1 : 0) + sign * (0.125 + outside)
        expect(visible({ center: [x, 0, 0.5], extent })).toBe(!outside)
        expect(visible({ center: [0, y, 0.5], extent })).toBe(!outside)
        expect(visible({ center: [0, 0, z], extent })).toBe(!outside)
      }
    }
  })
  it('tests rotated views and retains boxes spanning the camera', () => {
    const camera = { ...base, pitch: 37, yaw: -64, near: 0.1, far: 4 }
    const visible = makerFrustum(makerClip(camera))
    const center = makerCameraPosition(camera)
    const point: Point = [0, 0, 0]
    expect(visible({ center: camera.target, extent: point })).toBe(true)
    expect(visible({ center, extent: point })).toBe(false)
    expect(visible({ center, extent: [1, 1, 1] })).toBe(true)
    expect(visible({ center: [0, 2, 7], extent: [0.2, 0.2, 0.2] })).toBe(false)
  })
  it('rejects invalid projections and malformed bounds', () => {
    const clip = makerClip(base)
    const visible = makerFrustum(clip)
    expect(() => makerFrustum(clip.slice(1))).toThrow('clip')
    expect(() => makerFrustum(clip.with(7, NaN))).toThrow('clip')
    expect(() => visible({ center: base.target, extent: [0, 0, -1] })).toThrow('bounds')
    expect(() => visible({ center: [0, Infinity, 0], extent: [0, 0, 0] })).toThrow('bounds')
  })
  it('translates in the oblique camera plane and along the full view direction', () => {
    const turn = makerDrag(base, 1, 225, 250)
    const forward = makerDrag(turn, 3, 40, -60)
    expect(forward.target).toEqual([
      expect.closeTo(-0.2777772, 6),
      expect.closeTo(1.01618671, 6),
      expect.closeTo(0.00506553, 6),
    ])
    expect(makerDrag(turn, 7, 40, -60)).toEqual(forward)
    const pan = makerDrag(turn, 4, 0, -60)
    expect(pan.target[1]).toBeCloseTo(base.target[1] + 0.3 * Math.cos((50 * Math.PI) / 180), 6)
    expect(pan.target[0]).toBeCloseTo(pan.target[2], 6)
    const right = makerDrag(turn, 2, 40, -60)
    expect(right.target).toEqual([0, expect.closeTo(1.546, 6), 0])
    expect(right.distance).toBeCloseTo(2.3, 6)
    expect(makerDrag(turn, 6, 40, -60)).toEqual(right)
  })
  it('stops at the target without capping outward dolly or changing the lens', () => {
    expect(makerZoom(base, -1).distance).toBeCloseTo(1.9, 6)
    expect(makerZoom(base, 400).distance).toBeCloseTo(82.1, 5)
    expect(makerZoom(base, -400)).toEqual({ ...base, distance: 0 })
    expect(makerDrag(base, 2, -10000, 0).distance).toBe(0)
    expect(() => makerZoom(base, Infinity)).toThrow()
  })
})
