import { test, expect } from '@playwright/test'
import { openRuntime } from './browser'
import { sampleCard } from '../tests/fixtures/kk'

for (const level of ['core', 'compatibility'] as const) {
  test('draws live Maker geometry, masks and ordered materials on ' + level, async ({ page }) => {
    test.setTimeout(60_000)
    await openRuntime(page)
    const result = await page.evaluate(
      async ({ level, card }) => {
        const adapter = await navigator.gpu?.requestAdapter({ featureLevel: level })
        if (!adapter) return null
        const device = await adapter.requestDevice()
        const control = new AbortController()
        const errors: string[] = []
        device.pushErrorScope('validation')
        try {
          const path = '/gpu/maker.js'
          const { createMakerRenderer }: typeof import('../src/gpu/maker') = await import(path)
          const entry = '/web/legacy/maker.js'
          const {
            mountMakerPreview,
            initialMakerCamera,
          }: typeof import('../src/web/legacy/maker') = await import(entry)
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = 2
          const ctx = canvas.getContext('2d')!
          async function png(top: string, bottom: string) {
            ctx.fillStyle = top
            ctx.fillRect(0, 0, 2, 1)
            ctx.fillStyle = bottom
            ctx.fillRect(0, 1, 2, 1)
            const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!)))
            return new Uint8Array(await blob.arrayBuffer())
          }
          const identity = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
          const base = {
            indices: Uint32Array.of(0, 1, 2),
            queue: 1,
            tint: [1, 1, 1, 1],
            scaleOffset: [1, 1, 0, 0],
          } as const
          const mesh = {
            name: 'Surface',
            highlight: true,
            bones: [0, -1],
            positions: Float32Array.of(-0.875, -0.5, 0.4, -0.125, -0.5, 0.4, -0.5, 0.5, 0.4),
            normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
            joints: new Int32Array(12),
            weights: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0),
            uv: Float32Array.of(0.25, 0.75, 0.25, 0.75, 0.25, 0.75),
            inverseBind: identity,
            surfaces: [
              { ...base, queue: 4, mask: await png('#000', '#fff') },
              { ...base, queue: 2, albedo: await png('#ff0000', '#00ff00') },
              {
                ...base,
                queue: 3,
                palette: {
                  map: await png('#00ff00', '#000'),
                  second: [0, 0, 1, 1],
                  third: [0, 1, 0, 1],
                },
                mask: await png('#fff', '#000'),
              },
              base,
            ],
          } as const
          const renderer = await createMakerRenderer(device, 'rgba8unorm', [mesh], control.signal)
          const target = device.createTexture({
            size: [64, 64],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
          })
          const read = device.createBuffer({
            size: 512,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          })
          const rest = [Float64Array.from(identity)]
          async function draw(x: number, hover = false, delta?: Float32Array) {
            const world = x === 0 ? rest : [Float64Array.from(identity)]
            if (x !== 0) world[0]![12] = x
            const stream = renderer.draw(
              target,
              identity,
              world,
              hover ? { targets: [0], color: [1, 0, 0, 1] } : undefined,
              delta && new Map([[0, { delta }]]),
            )[0]!
            const encoder = device.createCommandEncoder()
            encoder.copyTextureToBuffer(
              { texture: target, origin: [0, 32] },
              { buffer: read, bytesPerRow: 256 },
              [64, 1],
            )
            encoder.copyBufferToBuffer(stream, 0, read, 256, 32)
            device.queue.submit([encoder.finish()])
            await read.mapAsync(GPUMapMode.READ)
            const data = read.getMappedRange()
            const row = new Uint8Array(data)
            const values = [
              ...row.slice(64, 68),
              ...row.slice(192, 196),
              new Float32Array(data)[64],
            ]
            read.unmap()
            return values
          }
          const frames = [
            await draw(0),
            await draw(1),
            await draw(0),
            await draw(0, true),
            await draw(0),
            await draw(0, false, Float32Array.of(1, 0, 0, 1, 0, 0, 1, 0, 0)),
            await draw(0),
          ]
          renderer.destroy()
          target.destroy()
          read.destroy()
          const workspace = new window.runtime.Workspace()
          const { loaded } = await window.runtime.openFiles(
            workspace,
            [new File([Uint8Array.from(card)], 'Test.png')],
            control.signal,
          )
          const asset = loaded[0]!
          const local = Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1, 1)
          const samples = new Float32Array(270)
          for (let i = 0; i < 27; i++) {
            samples.set(local, i * 10)
            samples[i * 10] = (i - 13) / 24
          }
          const table = { tracks: new Map(), bindings: [] }
          const model = {
            asset,
            meshes: [mesh],
            nodes: [{ name: 'root', parent: -1, local }],
            camera: initialMakerCamera,
            curves: { body: table, head: table },
            calibration: [{ name: 'root', control: 0, neutral: local, samples }],
          }
          const mounted = await mountMakerPreview(
            document.body,
            workspace,
            model,
            device,
            control.signal,
            (e) => errors.push(String(e)),
          )
          const tick = () => new Promise((resolve) => requestAnimationFrame(resolve))
          const counts = [mounted.frames]
          workspace.begin('b0')
          workspace.move(0.25)
          workspace.move(0.75)
          await tick()
          counts.push(mounted.frames)
          workspace.cancel()
          await tick()
          counts.push(mounted.frames)
          workspace.commitFields([{ field: 'b0', value: 0.875 }])
          await tick()
          counts.push(mounted.frames)
          workspace.undo()
          await tick()
          counts.push(mounted.frames)
          const revision = workspace.revision
          const scroll = (deltaY: number, deltaMode: number) =>
            mounted.canvas.dispatchEvent(
              new WheelEvent('wheel', { deltaY, deltaMode, cancelable: true }),
            )
          const accepted = scroll(-100, 0)
          await tick()
          const distance = mounted.camera?.distance
          scroll(3, 1)
          await tick()
          const camera = {
            accepted,
            distance,
            restored: mounted.camera?.distance,
            frames: mounted.frames,
            unchanged: workspace.revision === revision,
          }
          workspace.clear()
          const hidden = mounted.canvas.hidden
          control.abort()
          const connected = mounted.canvas.isConnected
          await device.queue.onSubmittedWorkDone()
          const validation = await device.popErrorScope()
          return {
            camera,
            counts,
            frames,
            hidden,
            connected,
            errors,
            validation: validation?.message ?? null,
          }
        } finally {
          control.abort()
          device.destroy()
        }
      },
      { level, card: Array.from(sampleCard()) },
    )
    if (test.info().project.name === 'webgpu')
      expect(result, 'Required Maker WebGPU adapter').not.toBeNull()
    if (!result) {
      test.skip(true, 'No WebGPU ' + level + ' adapter on this host')
      return
    }
    expect(result.validation).toBeNull()
    expect(result.errors).toEqual([])
    expect(result.frames[0]).toEqual([0, 0, 255, 255, 0, 0, 0, 0, -0.875])
    expect(result.frames[1]).toEqual([0, 0, 0, 0, 0, 0, 255, 255, 0.125])
    expect(result.frames[2]).toEqual(result.frames[0])
    expect(result.frames[3]).toEqual([255, 0, 255, 255, 0, 0, 0, 0, -0.875])
    expect(result.frames[4]).toEqual(result.frames[0])
    expect(result.frames[5]).toEqual(result.frames[1])
    expect(result.frames[6]).toEqual(result.frames[0])
    expect(result.counts).toEqual([1, 2, 3, 4, 5])
    expect(result.camera).toEqual({
      accepted: false,
      distance: expect.closeTo(1.9, 6),
      restored: expect.closeTo(2.1, 6),
      frames: 7,
      unchanged: true,
    })
    expect(result.hidden).toBe(true)
    expect(result.connected).toBe(false)
  })
}
