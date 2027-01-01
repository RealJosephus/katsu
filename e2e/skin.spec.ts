import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'
import { build } from 'vite'

for (const level of ['core', 'compatibility'] as const) {
  test(
    'reads the signed skin stream across batches on a ' + level + ' device',
    async ({ page }) => {
      test.setTimeout(60_000)
      const built = await build({
        configFile: false,
        publicDir: false,
        logLevel: 'error',
        build: {
          write: false,
          target: 'es2023',
          lib: { entry: resolve('src/gpu/skin.ts'), formats: ['es'] },
        },
      })
      if (!Array.isArray(built)) throw new Error('Missing skin pipeline build')
      await page.route('**/skin.html', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
      )
      await page.route('**/skin.mjs', (route) =>
        route.fulfill({ contentType: 'text/javascript', body: built[0]!.output[0].code }),
      )
      await page.goto('/skin.html')
      const result = await page.evaluate(async (featureLevel) => {
        const path = '/skin.mjs'
        const { createSkinPipeline }: typeof import('../src/gpu/skin') = await import(path)
        const adapter = await navigator.gpu?.requestAdapter({ featureLevel })
        if (!adapter) return null
        const device = await adapter.requestDevice()
        device.pushErrorScope('validation')
        try {
          const pipeline = await createSkinPipeline(device)
          const count = 65537
          const positions = new Float32Array(count * 3)
          const normals = new Float32Array(count * 3)
          const joints = new Int32Array(count * 4)
          const weights = new Float32Array(count * 4)
          const delta = new Float32Array(count * 3)
          const normalDelta = new Float32Array(count * 3)
          for (let i = 0; i < count; ++i) {
            positions.set([i % 16, 1, 2], i * 3)
            normals[i * 3] = 1
            delta.set([i / 65536, 0.5, 0], i * 3)
            normalDelta[i * 3 + 1] = 1
            joints.set([i % 257, 257, -1, 999], i * 4)
            weights.set([1.25, -0.25, 0, -0], i * 4)
          }
          const inverseBind = new Float32Array(260 * 16)
          const world = new Float32Array(259 * 16)
          for (let k = 0; k < 258; ++k) {
            const shift = k === 257 ? -2 : k / 8
            inverseBind.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, shift, 0, 0, 1], k * 16)
            world.set([-2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, k === 257 ? 5 : 1, 0, 0, 1], k * 16)
          }
          const source = { positions, normals, joints, weights, inverseBind }
          const part = pipeline.prepare(source)
          const tangents = new Float32Array(count * 4)
          for (let i = 0; i < count; i++) tangents.set([0, 1, i % 3, i % 2 ? -1 : 1], 4 * i)
          const framed = pipeline.prepare({ ...source, basis: { tangents, normals: 'linear' } })
          // The second part references the same pose with a different inverse bind.
          const other = pipeline.prepare({
            positions: positions.subarray(0, 3),
            normals: normals.subarray(0, 3),
            joints: Int32Array.of(0, -1, -1, -1),
            weights: Float32Array.of(1, 0, 0, 0),
            inverseBind: inverseBind.slice(16, 32),
          })
          inverseBind.fill(NaN)
          const frame = { revision: 1, world, delta, normalDelta }
          const first = part.deform(frame)
          const reused = part.deform(frame) === first
          const otherStream = other.deform({ revision: 1, world })
          const staging = device.createBuffer({
            size: count * 32,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
          })
          async function read(buffer: GPUBuffer) {
            const cmd = device.createCommandEncoder()
            cmd.copyBufferToBuffer(buffer, 0, staging, 0, buffer.size)
            device.queue.submit([cmd.finish()])
            await staging.mapAsync(GPUMapMode.READ)
            const bytes = staging.getMappedRange().slice(0, buffer.size)
            staging.unmap()
            return new Float32Array(bytes)
          }
          function failure(run: () => unknown) {
            try {
              run()
              return ''
            } catch (error) {
              return String(error)
            }
          }
          const abort = AbortSignal.abort()
          const rejected = [
            failure(() => part.deform({ revision: 2, world }, abort)),
            failure(() => part.deform({ revision: 0, world })),
            failure(() => part.deform({ revision: 2, world: world.subarray(0, 16 * 257) })),
            failure(() => part.deform({ revision: 2, world, delta: new Float32Array(3) })),
          ]
          function compare(data: Float32Array, active: boolean) {
            let peak = 0
            for (let i = 0; i < count; ++i) {
              // The reflected, nonuniform scale acts after the part-local translation.
              const x = -1 - 2 * ((i % 16) + (active ? i / 65536 : 0)) - 0.3125 * (i % 257)
              const nx = active ? -1 / Math.sqrt(5) : -1
              const ny = active ? 2 / Math.sqrt(5) : 0
              const row = [x, active ? 1.5 : 1, 2, 1, nx, ny, 0, 0]
              for (let c = 0; c < 8; ++c)
                peak = Math.max(peak, Math.abs(data[i * 8 + c]! - row[c]!))
            }
            return peak
          }
          const firstError = compare(await read(first.buffer), true)
          if (first.basis) throw new Error('Unexpected skin basis')
          const linear = framed.deform(frame)
          const directions = await read(linear.basis!)
          const vertices = await read(linear.buffer)
          let basisError = 0
          for (let i = 0; i < count; i++) {
            const z = i % 3,
              length = Math.hypot(1, z)
            const expected = [0, 1 / length, z / length, i % 2 ? -1 : 1, -2, 1, 0, 0]
            for (let k = 0; k < 8; k++)
              basisError = Math.max(basisError, Math.abs(directions[8 * i + k]! - expected[k]!))
            basisError = Math.max(
              basisError,
              Math.abs(vertices[8 * i + 4]! + 2 / Math.sqrt(5)),
              Math.abs(vertices[8 * i + 5]! - 1 / Math.sqrt(5)),
            )
          }
          const moved = framed.deform({
            revision: 2,
            world,
            placement: Float32Array.of(0, 1, 0, 0, -3, 0, 0, 0, 0, 0, 4, 0, 90, 8, 7, 1),
          })
          const updated = await read(moved.basis!)
          for (let i = 0; i < count; i++) {
            const z = 4 * (i % 3),
              length = Math.hypot(3, z)
            const expected = [-3 / length, 0, z / length, i % 2 ? -1 : 1, 0, -2, 0, 0]
            for (let k = 0; k < 8; k++)
              basisError = Math.max(basisError, Math.abs(updated[8 * i + k]! - expected[k]!))
          }
          framed.destroy()
          const otherValues = Array.from(await read(otherStream.buffer))
          const restored = part.deform({ revision: 2, world })
          const secondError = compare(await read(restored.buffer), false)
          // Alternate spherical and dual-quaternion vertices over a new batch boundary.
          const deforms = new Uint8Array(count)
          const c = new Float32Array(count * 3),
            r0 = c.slice(),
            r1 = c.slice()
          for (let i = 0; i < count; i++) {
            deforms[i] = i % 2 === 0 ? 3 : 4
            r0[i * 3 + 1] = 1
            r1[i * 3 + 1] = -1
            positions.set([1, 0, 0], i * 3)
            delta.set([0, 0.25, 0], i * 3)
            joints.set([0, 1, -1, -1], i * 4)
            weights.set([0.75, 0.25, 0, 0], i * 4)
          }
          const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
          const binds = Float32Array.of(...identity, ...identity)
          const special = pipeline.prepare({
            ...source,
            inverseBind: binds,
            deforms,
            sdef: { c, r0, r1 },
          })
          const invalid = failure(() => special.deform({ revision: 1, world }))
          const pose = Float32Array.of(0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 2, 0, 0, 1, ...identity)
          const data = await read(special.deform({ revision: 1, world: pose, delta }).buffer)
          // A reflected, sheared instance must not enter the rigid bone palette.
          const placement = Float32Array.of(-2, 0, 0, 0, 1, 3, 0, 0, 0, 0, 0.1, 0, 5, -2, 7, 1)
          const placed = await read(
            special.deform({ revision: 2, world: pose, delta, placement }).buffer,
          )
          const cleared = await read(special.deform({ revision: 3, world: pose, delta }).buffer)
          special.destroy()
          const half = 0.75 * Math.SQRT1_2
          const norm = half ** 2 + (half + 0.25) ** 2
          const angle = 2 * Math.atan2(half, half + 0.25)
          // Spherical pivot correction contributes -3/16 on each axis.
          const answers = [
            [(3 * Math.PI) / 8, 1.5 - 3 / 16, -3 / 16],
            [angle, (2 * half * (2 * half + 0.25)) / norm, (-0.5 * half) / norm],
          ] as const
          let specialError = 0
          let placementError = 0
          let restoredSource = true
          for (let i = 0; i < count; i++) {
            const [theta, tx, ty] = answers[i % 2]!
            const x = Math.cos(theta),
              y = Math.sin(theta)
            const expected = [tx + x - 0.25 * y, ty + y + 0.25 * x, 0, 1, x, y, 0, 0]
            const nx = -x / 2,
              ny = (y - nx) / 3
            const length = Math.hypot(nx, ny)
            const target = [
              5 - 2 * expected[0]! + expected[1]!,
              3 * expected[1]! - 2,
              7,
              1,
              nx / length,
              ny / length,
              0,
              0,
            ]
            for (let k = 0; k < 8; k++) {
              specialError = Math.max(specialError, Math.abs(data[i * 8 + k]! - expected[k]!))
              placementError = Math.max(placementError, Math.abs(placed[i * 8 + k]! - target[k]!))
              if (!Object.is(data[i * 8 + k], cleared[i * 8 + k])) restoredSource = false
            }
          }
          part.destroy()
          part.destroy()
          other.destroy()
          staging.destroy()
          rejected.push(failure(() => part.deform({ revision: 3, world })))
          return {
            firstError,
            basisError,
            specialError,
            placementError,
            restoredSource,
            samples: Array.from(data.subarray(0, 16)),
            invalid,
            secondError,
            reused,
            otherValues,
            rejected,
            slots: [first.usedSlots, first.extraWorldSlots, first.extraBindSlots],
            vertexCount: first.vertexCount,
            sameBuffer: restored.buffer === first.buffer,
            validation: (await device.popErrorScope())?.message ?? null,
          }
        } finally {
          device.destroy()
        }
      }, level)
      if (test.info().project.name === 'webgpu')
        expect(result, 'Required WebGPU adapter').not.toBeNull()
      if (!result) {
        test.skip(true, 'No WebGPU ' + level + ' adapter on this host')
        return
      }
      expect(result.validation).toBeNull()
      expect(result.vertexCount).toBe(65537)
      expect(result.reused).toBe(true)
      expect(result.sameBuffer).toBe(true)
      expect(result.slots).toEqual([258, 1, 2])
      expect(result.rejected[0]).toContain('AbortError')
      expect(result.rejected[1]).toContain('Stale skin revision')
      expect(result.rejected[2]).toContain('Missing world matrix for joint 257')
      expect(result.rejected[3]).toContain('Invalid position morph length')
      expect(result.rejected[4]).toContain('Inactive skin part')
      expect(result.firstError).toBeLessThan(1e-5)
      expect(result.basisError).toBeLessThan(1e-5)
      expect(result.secondError).toBeLessThan(1e-5)
      expect(result.specialError, JSON.stringify(result.samples)).toBeLessThan(1e-5)
      expect(result.placementError).toBeLessThan(1e-5)
      expect(result.restoredSource).toBe(true)
      expect(result.invalid).toContain('Non-rigid transform')
      // Reflection can produce negative zero. Compare every component numerically.
      const expected = [0.75, 1, 2, 1, -1, 0, 0, 0]
      expect(result.otherValues).toHaveLength(expected.length)
      for (const [index, value] of result.otherValues.entries()) {
        expect(value === expected[index], 'Second part component ' + index + ' was ' + value).toBe(
          true,
        )
      }
    },
  )
}
