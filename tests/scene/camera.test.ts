import { describe, expect, it } from 'vitest'
import { fit, orbit, pan, project, unproject, zoom, type Point } from '../../src/scene/camera'

const camera = fit([
  { min: [-2, 1, -1], max: [0, 5, 1] },
  { min: [1, 2, -1], max: [2, 4, 0] },
])
const point: Point = [1.32, 2.4, -0.75]

describe('source-space orthographic view', () => {
  it.each(['+Z', '-Z'] as const)(
    'faces a right-handed %s avatar without mirroring its pose',
    (front) => {
      const source = fit([{ min: [-1, -1, -1], max: [1, 1, 1] }], front)
      const view = project(source, 300, 300)
      const sign = front === '+Z' ? 1 : -1
      expect(view.right[0]).toBe(sign)
      expect(view.forward[2]).toBe(-sign)
      expect(unproject(view, 200, 100, 0.25)[2]).toBe(sign * 2)
      const rotated = project(orbit(source, -0.5, 0.3), 400, 300)
      const m = rotated.matrix
      const p = unproject(rotated, 120, 105, 0.125)
      for (const [i, value] of [-0.4, 0.3, 0.125].entries()) {
        expect(m[i]! * p[0] + m[i + 4]! * p[1] + m[i + 8]! * p[2] + m[i + 12]!).toBeCloseTo(
          value,
          6,
        )
      }
    },
  )
  it('unions the measured bounds and keeps the shorter screen side in frame', () => {
    expect(camera.target).toEqual([0, 3, 0])
    for (const [w, h] of [
      [748, 322],
      [300, 411],
    ] as const) {
      const view = project(camera, w, h)
      expect(unproject(view, w / 2, h / 2, 0.5)).toEqual(camera.target)
      expect(unproject(view, w, 0, 1)[0]).toBeGreaterThan(2)
      expect(unproject(view, w, 0, 1)[1]).toBeGreaterThan(5)
      expect(unproject(view, 0, h, 0)[2]).toBeLessThan(-1)
    }
  })
  it('inverts the GPU matrix after orbit, pan and cursor-centered zoom', () => {
    const a = project(orbit(camera, 0.61, -0.44), 713, 512)
    const b = project(pan(a, 17, -8), 713, 512)
    const c = project(zoom(b, 134, 170, 0.8), 713, 512)
    const original = unproject(a, 117, 178, 0.4)
    for (const [i, v] of unproject(c, 134, 170, 0.4).entries())
      expect(v).toBeCloseTo(original[i]!, 10)
    const m = c.matrix
    const clip = (i: number) =>
      m[i]! * point[0] + m[i + 4]! * point[1] + m[i + 8]! * point[2] + m[i + 12]!
    const back = unproject(c, ((clip(0) + 1) * 713) / 2, ((1 - clip(1)) * 512) / 2, clip(2))
    back.forEach((v, i) => expect(v).toBeCloseTo(point[i]!, 5))
  })
  it('bounds travel and rejects empty, collapsed or non-finite frames', () => {
    expect(orbit(camera, 0, 10).pitch).toBe(Math.PI / 2)
    expect(() => fit([])).toThrow()
    expect(() => fit([{ min: point, max: point }])).toThrow()
    expect(() => fit([{ min: [0, NaN, 0], max: point }])).toThrow()
    expect(() => project(camera, 0, 32)).toThrow()
    expect(() => project({ ...camera, yaw: NaN }, 128, 32)).toThrow()
    expect(() => zoom(project(camera, 64, 64), 0, 0, -1)).toThrow()
  })
})
