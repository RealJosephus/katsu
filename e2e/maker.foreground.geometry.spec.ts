import { expect, test } from '@playwright/test'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test(
    'composites Maker hair against eye stencil and actual depth on ' + level,
    async ({ page }) => {
      await openRuntime(page)
      const result = await page.evaluate(async (level) => {
        const adapter = await navigator.gpu?.requestAdapter({ featureLevel: level })
        if (!adapter) return null
        const device = await adapter.requestDevice()
        device.pushErrorScope('validation')
        try {
          const path = '/gpu/maker.js'
          const { createMakerRenderer }: typeof import('../src/gpu/maker') = await import(path)
          const statePath = '/scene/makerForeground.js'
          const { makerForeground }: typeof import('../src/scene/makerForeground') = await import(
            statePath
          )
          const canvas = document.createElement('canvas')
          canvas.width = 4
          canvas.height = 1
          const ctx = canvas.getContext('2d')!
          async function png(...colors: string[]) {
            ctx.clearRect(0, 0, 4, 1)
            for (let x = 0; x < 4; x++) {
              ctx.fillStyle = colors[x] ?? colors[0]!
              ctx.fillRect(x, 0, 1, 1)
            }
            return new Uint8Array(
              await (
                await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!)))
              ).arrayBuffer(),
            )
          }
          const identity = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
          const white = [1, 1, 1, 1] as const
          const unit = [1, 1, 0, 0] as const
          const base = {
            indices: Uint32Array.of(0, 1, 2),
            queue: 3000,
            tint: white,
            scaleOffset: unit,
          }
          function panel(z: number, surface: import('../src/gpu/maker').MakerSurface) {
            return {
              name: surface.layer ?? 'probe',
              bones: [0],
              positions: Float32Array.of(-1, -1, z, -1, 3, z, 3, -1, z),
              normals: Float32Array.of(0, 0, -1, 0, 0, -1, 0, 0, -1),
              joints: new Int32Array(12),
              weights: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0),
              uv: Float32Array.of(0, 0.5, 0, 0.5, 2, 0.5),
              inverseBind: identity,
              surfaces: [surface],
            }
          }
          const clear = { map: await png('transparent'), color: white, scaleOffset: unit }
          const hair = {
            ...base,
            layer: 'frontHair',
            mask: await png('#f00', '#f00', '#f00', '#7f0000'),
            palette: { map: await png('#f00'), second: white, third: white },
            tint: [1, 0, 0, 1],
          } as const
          const green = await png('transparent', '#00ff007f', '#00ff0080', '#0f0')
          const renderer = await createMakerRenderer(
            device,
            'rgba8unorm',
            [
              panel(0.25, hair),
              panel(0.5, { ...base, layer: 'brow', tint: [0, 0, 1, 1] }),
              panel(0.5, { ...base, layer: 'sclera', albedo: green }),
              {
                ...panel(0.5, { ...base, layer: 'iris', albedo: clear.map }),
                iris: {
                  tangents: Float32Array.of(1, 0, 0, -1, 1, 0, 0, -1, 1, 0, 0, -1),
                  rotation: 0,
                  expressionST: unit,
                  upper: clear,
                  lower: clear,
                },
              },
              panel(0.75, base),
              panel(0.6, hair),
              panel(0.5, { ...base, layer: 'special' }),
              panel(0.25, {
                ...hair,
                albedo: await png('#ffffff80'),
                mask: await png('#fe0000', '#ff0000', '#800000', '#ff0000'),
              }),
              panel(0.5, { ...base, layer: 'eyeline', indices: Uint32Array.of(0, 2, 1) }),
              panel(0.1, { ...base, layer: 'special' }),
            ],
            undefined,
            new Map([
              [
                'mark',
                {
                  width: 1,
                  height: 1,
                  format: 'rgba8',
                  repeat: true,
                  srgb: false,
                  pixels: Uint8Array.of(0, 255, 0, 128),
                },
              ],
            ]),
          )
          const target = device.createTexture({
            size: [4, 1],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
          })
          const buffer = device.createBuffer({
            size: 16,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          })
          const world = [Float64Array.from(identity)]
          const pattern = { id: 0, morph: 0, showBase: true, showIris: true }
          const mark = {
            ...pattern,
            id: 21,
            special: {
              slot: 0,
              texture: { name: 'mark', archive: 'eyes' },
              tiles: [1, 1, 1],
              sizeSpeed: 0,
              sizeWidth: 0,
              angleSpeed: 0,
              sway: 0,
            },
          }
          async function draw(eyes: number, brows: number, ...visible: number[]) {
            const hidden = new Set(
              [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((i) => !visible.includes(i)),
            )
            const special = visible.includes(6)
            const state = makerForeground(undefined, special ? mark : pattern, eyes, brows, null)
            renderer.draw(
              target,
              identity,
              world,
              undefined,
              undefined,
              hidden,
              special
                ? {
                    selection: {
                      pattern: mark,
                      hidden: new Set(),
                      specialSlot: 6,
                      animated: false,
                    },
                    seconds: 0,
                  }
                : undefined,
              state,
            )
            const encoder = device.createCommandEncoder()
            encoder.copyTextureToBuffer({ texture: target }, { buffer }, [4, 1])
            device.queue.submit([encoder.finish()])
            await buffer.mapAsync(GPUMapMode.READ)
            const bytes = new Uint8Array(buffer.getMappedRange())
            const pixels = Array.from({ length: 4 }, (_, i) =>
              Array.from(bytes.subarray(i * 4, i * 4 + 4)),
            )
            buffer.unmap()
            return pixels
          }
          const frames = [
            await draw(2, 1, 0, 2),
            await draw(1, 1, 0, 2),
            await draw(1, 2, 0, 1),
            await draw(2, 1, 0, 1),
            await draw(2, 1, 0, 3),
            await draw(2, 1, 0, 2, 4),
            await draw(2, 1, 0, 6, 4),
            await draw(1, 1, 0, 6, 4),
            await draw(1, 1, 2, 5),
            await draw(2, 2, 0, 8),
            await draw(1, 1, 7),
            // An unselected special renderer cannot reveal its default white texture.
            await draw(2, 1, 9),
            await draw(2, 1, 6, 9),
            await draw(2, 1, 0, 2),
          ]
          renderer.destroy()
          return { frames, error: (await device.popErrorScope())?.message }
        } finally {
          device.destroy()
        }
      }, level)
      if (test.info().project.name === 'webgpu')
        expect(result, 'Required Maker WebGPU adapter').not.toBeNull()
      if (!result) {
        test.skip(true, 'No WebGPU ' + level + ' adapter on this host')
        return
      }
      const red = [255, 0, 0, 255],
        blue = [0, 0, 255, 255],
        green = [0, 255, 0, 255]
      const none = [0, 0, 0, 0],
        white = [255, 255, 255, 255],
        edge = [0, 188, 0, 64]
      expect(result.error).toBeUndefined()
      expect(result.frames).toEqual([
        [red, red, edge, green],
        [red, red, red, green],
        [blue, blue, blue, blue],
        [red, red, red, blue],
        [none, none, none, none],
        [red, red, white, white],
        [green, green, green, green],
        [red, red, red, green],
        [red, red, [187, 188, 0, 191], green],
        [red, red, red, none],
        [none, [188, 0, 0, 64], none, [188, 0, 0, 64]],
        [none, none, none, none],
        [green, green, green, green],
        [red, red, edge, green],
      ])
    },
  )
}
