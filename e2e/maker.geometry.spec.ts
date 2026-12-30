import { test, expect } from '@playwright/test'
import { encode } from '@msgpack/msgpack'
import { faceFixture } from '../tests/assets/faceFixture'
import { openRuntime } from './browser'
import { sampleCard } from '../tests/fixtures/kk'

for (const level of ['core', 'compatibility'] as const) {
  test('draws live Maker geometry, masks and ordered materials on ' + level, async ({ page }) => {
    test.setTimeout(60_000)
    await openRuntime(page)
    const result = await page.evaluate(
      async ({ level, card, head }) => {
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
            loadMakerFace,
            initialMakerCamera,
          }: typeof import('../src/web/legacy/maker') = await import(entry)
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = 2
          const ctx = canvas.getContext('2d')!
          async function png(top: string, bottom: string) {
            ctx.clearRect(0, 0, canvas.width, canvas.height)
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
          async function draw(x: number, hover = false, delta?: Float32Array, hide = false) {
            const world = x === 0 ? rest : [Float64Array.from(identity)]
            if (x !== 0) world[0]![12] = x
            const stream = renderer.draw(
              target,
              identity,
              world,
              hover ? { targets: [0], color: [1, 0, 0, 1] } : undefined,
              delta && new Map([[0, { delta }]]),
              hide ? new Set([0]) : undefined,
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
            await draw(0, true, undefined, true),
            await draw(0, true),
          ]
          renderer.destroy()
          // Both palettes list both joints, but the two parts use different
          // slots. Count actual skin encoders and read both GPU streams.
          const pair = await createMakerRenderer(
            device,
            'rgba8unorm',
            [
              [0, 1, -1],
              [1, 0, -1],
            ].map((bones) => ({
              ...mesh,
              bones,
              surfaces: [base],
              highlight: false,
            })),
            control.signal,
          )
          const create = device.createCommandEncoder
          let dispatches = 0
          device.createCommandEncoder = (descriptor) => {
            if (descriptor?.label === 'Skin part') dispatches++
            return create.call(device, descriptor)
          }
          function translated(x: number) {
            const matrix = Float64Array.from(identity)
            matrix[12] = x
            return matrix
          }
          const shift = { delta: Float32Array.of(1, 0, 0, 1, 0, 0, 1, 0, 0) }
          async function sample(world: Float64Array[], morph = false) {
            dispatches = 0
            const streams = pair.draw(
              target,
              identity,
              world,
              undefined,
              morph ? new Map([[0, shift]]) : undefined,
            )
            const encoder = device.createCommandEncoder()
            streams.forEach((stream, i) => encoder.copyBufferToBuffer(stream, 0, read, i * 4, 4))
            device.queue.submit([encoder.finish()])
            await read.mapAsync(GPUMapMode.READ)
            const positions = new Float32Array(read.getMappedRange(), 0, 2)
            const values = [dispatches, ...positions]
            read.unmap()
            return values
          }
          const skinSamples: number[][] = []
          let rejected = ''
          try {
            const moved = [translated(0), translated(1)]
            skinSamples.push(await sample([translated(0), translated(0)]))
            skinSamples.push(await sample(moved))
            skinSamples.push(await sample([translated(0), translated(1 + 2 ** -26)]))
            skinSamples.push(await sample(moved, true))
            skinSamples.push(await sample([translated(0), translated(1)], true))
            skinSamples.push(await sample(moved))
            // A failure after updating the first slot must invalidate that palette.
            try {
              pair.draw(target, identity, [translated(1)])
            } catch (error) {
              rejected = String(error)
            }
            skinSamples.push(await sample(moved))
            skinSamples.push(await sample([translated(1), translated(0)]))
          } finally {
            device.createCommandEncoder = create
            pair.destroy()
          }
          const eyePath = '/scene/makerEyes.js'
          const { bindMakerEyes }: typeof import('../src/scene/makerEyes') = await import(eyePath)
          const units = [
            'cf_O_eyeline',
            'cf_O_eyeline_low',
            'cf_Ohitomi_L',
            'cf_Ohitomi_R',
            'cf_Ohitomi_L02',
            'cf_Ohitomi_R02',
            'cf_O_gag_eye_00',
            'cf_O_gag_eye_01',
            'cf_O_gag_eye_02',
          ].map((name) => ({ ...mesh, name, highlight: false, surfaces: [base] }))
          const replacement = {
            id: 21,
            morph: 21,
            showBase: false,
            showIris: false,
            special: {
              slot: 0,
              texture: { name: 'wheel', archive: 'chara/mt_eye_00.unity3d' },
              sizeSpeed: 0,
              sizeWidth: 0,
              angleSpeed: -0.5,
              sway: 0,
              tiles: [1, 1, 1],
            },
          }
          const tiles = {
            ...replacement,
            id: 32,
            special: {
              ...replacement.special,
              texture: { ...replacement.special.texture, name: 'tiles' },
              slot: 2,
              angleSpeed: 0,
              tiles: [1, 6, 1],
            },
          }
          const natural = { id: 0, morph: 0, showBase: true, showIris: true }
          const mark = {
            ...natural,
            id: 24,
            morph: 2,
            overlay: { name: 'mark', archive: 'chara/mt_eye_00.unity3d' },
          }
          const withBase = { ...tiles, id: 27, showBase: true, showIris: true }
          const rig = bindMakerEyes(units, [replacement, tiles, natural, mark, withBase])
          const pixels = Uint8Array.of(
            255,
            0,
            0,
            127,
            0,
            255,
            0,
            255,
            0,
            0,
            255,
            128,
            255,
            255,
            0,
            255,
          )
          const image = {
            width: 2,
            height: 2,
            srgb: false,
            repeat: true,
            format: 'rgba8',
            pixels,
          } as const
          const strip = new Uint8Array(2 * 12 * 4)
          for (let i = 0; i < 6; i++) strip.set(pixels, i * 16)
          strip.fill(0, 16, 32)
          const overlayPixels = Uint8Array.of(0, 255, 0, 255)
          const accent = {
            map: await png('transparent', '#fff'),
            color: base.tint,
            scaleOffset: base.scaleOffset,
          }
          const iris = {
            ...units[4]!,
            bones: [0],
            surfaces: [{ ...base, albedo: await png('#ff0000', '#0000ff') }],
            iris: {
              tangents: Float32Array.of(1, 0, 0, -1, 1, 0, 0, -1, 1, 0, 0, -1),
              rotation: 0.5,
              expressionST: [3, 3, -1, -0.8],
              upper: accent,
              lower: { ...accent, color: [1, 1, 0, 1] },
            },
          } as const
          const faceLayer = {
            ...mesh,
            highlight: false,
            name: 'cf_O_face',
            positions: mesh.positions.map((v, i) => (i % 3 === 0 ? v + 1 : v)),
            surfaces: [{ ...base, tint: [1, 0, 0, 1] }],
            eyeShadow: {
              map: { ...image, repeat: false },
              color: [1, 0.5, 1, 0.5],
              uv: Float32Array.of(0.75, 0.25, 0.75, 0.25, 0.75, 0.25),
            },
          } as const
          const eyeRenderer = await createMakerRenderer(
            device,
            'rgba8unorm',
            [...units.map((m, i) => (i === 4 ? iris : m)), faceLayer],
            control.signal,
            new Map<string, import('../src/assets/makerEyes').EyeTexture>([
              ['mark', { ...image, width: 1, height: 1, repeat: false, pixels: overlayPixels }],
              ['wheel', image],
              ['tiles', { ...image, height: 12, pixels: strip }],
            ]),
          )
          async function eyePixel(
            id: number,
            seconds: number,
            x = 16,
            layer?: 'base' | 'upper' | 'lower',
          ) {
            const shifted = {
              base: base.scaleOffset,
              upper: base.scaleOffset,
              lower: base.scaleOffset,
              ...(layer && { [layer]: [1, 1, 0, layer === 'base' ? 0.5 : -0.5] as const }),
            }
            eyeRenderer.draw(
              target,
              identity,
              rest,
              undefined,
              undefined,
              new Set([0, 1, 2, 3, 5]),
              {
                position: [0, 0, -1],
                selection: rig.select(id),
                ...(layer && { pupils: new Map([[4, shifted]]) }),
                seconds,
              },
            )
            const encoder = device.createCommandEncoder()
            encoder.copyTextureToBuffer(
              { texture: target, origin: [x, 32] },
              { buffer: read, bytesPerRow: 256 },
              [1, 1],
            )
            device.queue.submit([encoder.finish()])
            await read.mapAsync(GPUMapMode.READ)
            const color = Array.from(new Uint8Array(read.getMappedRange(), 0, 4))
            read.unmap()
            return color
          }
          const eyeFrames = [
            await eyePixel(21, 0),
            await eyePixel(21, 0.5),
            await eyePixel(21, 1),
            await eyePixel(32, 0.1),
            await eyePixel(32, 0.34),
            await eyePixel(0, 0),
            await eyePixel(24, 0),
            await eyePixel(0, 0),
            await eyePixel(0, 0, 16, 'base'),
            await eyePixel(24, 0, 16, 'base'),
            await eyePixel(0, 0, 16, 'upper'),
            await eyePixel(0, 0, 16, 'lower'),
            await eyePixel(0, 0),
          ]
          const makeupFrames = []
          for (const id of [0, 21, 24, 27, 0]) makeupFrames.push(await eyePixel(id, 0, 48))
          eyeRenderer.destroy()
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
          const data = await loadMakerFace(
            new File([Uint8Array.from(head)], 'bo_head_00.unity3d'),
            control.signal,
          )
          const renderers = new Map(data.targets.map((t, i) => [i + 1, t.rendererId]))
          const parts = data.targets.map((t) => {
            const count = t.positions.length / 3
            const weights = new Float32Array(count * 4)
            const normals = new Float32Array(count * 3)
            for (let i = 0; i < count; i++) {
              weights[4 * i] = 1
              normals[3 * i + 2] = 1
            }
            return {
              name: t.name,
              bones: [0],
              positions: t.positions,
              normals,
              weights,
              joints: new Int32Array(count * 4),
              inverseBind: identity,
              uv: new Float32Array(count * 2),
              surfaces: [base],
            }
          })
          const model = {
            asset,
            meshes: [mesh, ...parts],
            face: {
              data,
              renderers,
              gaze: { horizontal: 0, vertical: 0 },
              patterns: { eyes: 0, mouth: 0, brows: 0 },
            },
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
          const expressionFrames = []
          workspace.begin('status.mouthOpenMax')
          // Sub-percent movement leaves the effective channel weights unchanged.
          workspace.move(0.251)
          await tick()
          expressionFrames.push(mounted.frames)
          workspace.move(0.65)
          await tick()
          expressionFrames.push(mounted.frames)
          workspace.cancel()
          await tick()
          expressionFrames.push(mounted.frames)
          workspace.commitFields([{ field: 'status.eyesOpenMax', value: 0.5 }])
          await tick()
          expressionFrames.push(mounted.frames)
          workspace.undo()
          await tick()
          expressionFrames.push(mounted.frames)
          workspace.commitFields([{ field: 'status.eyebrowPtn', value: 1 }])
          await tick()
          const selected = mounted.frames
          workspace.undo()
          const start = performance.now()
          while (performance.now() - start < 180) await tick()
          await tick()
          const settled = mounted.frames
          await tick()
          const after = mounted.frames
          workspace.clear()
          const hidden = mounted.canvas.hidden
          control.abort()
          const connected = mounted.canvas.isConnected
          await device.queue.onSubmittedWorkDone()
          const validation = await device.popErrorScope()
          return {
            camera,
            counts,
            selected,
            settled,
            after,
            expressionFrames,
            frames,
            skinSamples,
            rejected,
            eyeFrames,
            makeupFrames,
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
      {
        level,
        head: Array.from(faceFixture()),
        card: Array.from(
          sampleCard(
            'KK',
            false,
            encode(
              {
                version: '0.0.0',
                eyesOpenMax: 0.75,
                eyesBlink: false,
                mouthOpenMax: 0.25,
                eyebrowPtn: 0,
              },
              { forceFloat32: true },
            ),
          ),
        ),
      },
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
    expect(result.rejected).toContain('Missing Maker bone: 1')
    expect(result.skinSamples).toEqual([
      [2, -0.875, -0.875],
      [1, -0.875, 0.125],
      [0, -0.875, 0.125],
      [1, 0.125, 0.125],
      [0, 0.125, 0.125],
      [1, -0.875, 0.125],
      [1, -0.875, 0.125],
      [2, 0.125, -0.875],
    ])
    expect(result.eyeFrames).toEqual([
      [0, 0, 255, 255],
      [0, 0, 0, 0],
      [0, 255, 0, 255],
      [0, 0, 0, 0],
      [0, 0, 255, 255],
      [0, 0, 255, 255],
      [0, 255, 0, 255],
      [0, 0, 255, 255],
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [255, 255, 255, 255],
      [255, 255, 0, 255],
      [0, 0, 255, 255],
    ])
    expect(result.makeupFrames).toEqual([
      [188, 137, 0, 255],
      [255, 0, 0, 255],
      [188, 137, 0, 255],
      [255, 0, 0, 255],
      [188, 137, 0, 255],
    ])
    expect(result.frames[3]).toEqual([255, 0, 255, 255, 0, 0, 0, 0, -0.875])
    expect(result.frames[4]).toEqual(result.frames[0])
    expect(result.frames[5]).toEqual(result.frames[1])
    expect(result.frames[6]).toEqual(result.frames[0])
    expect(result.frames[7]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, -0.875])
    expect(result.frames[8]).toEqual(result.frames[3])
    expect(result.selected).toBeGreaterThan(11)
    expect(result.settled).toBeGreaterThan(result.selected)
    expect(result.after).toBe(result.settled)
    expect(result.counts).toEqual([1, 2, 3, 4, 5])
    expect(result.camera).toEqual({
      accepted: false,
      distance: expect.closeTo(1.9, 6),
      restored: expect.closeTo(2.1, 6),
      frames: 7,
      unchanged: true,
    })
    expect(result.expressionFrames).toEqual([7, 8, 9, 10, 11])
    expect(result.hidden).toBe(true)
    expect(result.connected).toBe(false)
  })
}
