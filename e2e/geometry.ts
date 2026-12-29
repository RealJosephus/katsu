import { expect, test, type Page } from '@playwright/test'
import type { GpuLease, GpuState } from '../src/gpu/probe'
import type { Presentation, Viewport } from '../src/gpu/viewport'
import type { GeometryScene } from '../src/scene/geometry'
import type { Orbit } from '../src/scene/camera'

/** Exercise a file worker, a persistent CPU pose and a replaceable WebGPU device. */
export async function geometry(page: Page, name: string, bytes: Uint8Array) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const handle = await page.evaluateHandle(
    async ({ name, bytes }) => {
      const { run, snapshot, Workspace, changes } = window.runtime
      const owner = new AbortController()
      const signal = owner.signal
      const source = snapshot(new File([Uint8Array.from(bytes)], name))
      const { asset } = await run({ kind: 'open', source, name }, signal)
      const workspace = new Workspace()
      workspace.add([asset])
      const request = { source: asset.source, inspection: asset.inspection }
      const bundle = { ...request, directory: asset.bundle!, ordinal: 0 }
      async function load(): Promise<GeometryScene> {
        switch (asset.format) {
          case 'unity':
            return (await run({ kind: 'geometry', ...bundle }, signal)).scene
          case 'vrm':
            return (await run({ kind: 'avatarGeometry', ...request }, signal)).scene
          case 'pmx':
            return (await run({ kind: 'modelGeometry', ...request }, signal)).scene
          default:
            throw new Error('Unexpected format ' + asset.format)
        }
      }
      const { parts } = await load()
      const poseUrl = '/scene/pose.js'
      const viewportUrl = '/gpu/viewport.js'
      const cameraUrl = '/scene/camera.js'
      const gpuUrl = '/gpu/probe.js'
      const { createPose }: typeof import('../src/scene/pose') = await import(poseUrl)
      const { createViewport }: typeof import('../src/gpu/viewport') = await import(viewportUrl)
      const { fit, project, orbit, zoom }: typeof import('../src/scene/camera') = await import(
        cameraUrl
      )
      const { runGpuSession }: typeof import('../src/gpu/probe') = await import(gpuUrl)
      const pose = createPose({ parts })
      const summary = {
        format: asset.format,
        parts: parts.length,
        vertices: parts.reduce((n, p) => n + p.mesh.vertexCount, 0),
        triangles: parts.reduce((n, p) => n + p.mesh.indices.length / 3, 0),
        sections: parts.reduce((n, p) => n + p.mesh.submeshes.length, 0),
      }
      const canvas = document.createElement('canvas')
      canvas.style.display = 'block'
      document.body.style.margin = '0'
      document.body.append(canvas)
      function resize() {
        canvas.width = Math.min(innerWidth, 512)
        canvas.height = Math.min(innerHeight, 320)
      }
      resize()
      let pointer: [number, number] | undefined
      canvas.addEventListener('pointerup', (event) => {
        const rect = canvas.getBoundingClientRect()
        pointer = [
          Math.floor(((event.clientX - rect.left) * canvas.width) / rect.width),
          Math.floor(((event.clientY - rect.top) * canvas.height) / rect.height),
        ]
      })
      const failures: string[] = []
      const losses: { generation: number; reason: string }[] = []
      const generations: number[] = []
      let attempts = 0
      let lease: GpuLease
      let renderer: Viewport
      let context: GPUCanvasContext
      let camera: Orbit
      let options: Presentation = { selected: 0, solo: null, mode: 'lit' }
      let notify: (state: GpuState) => void
      let rejectSession: (error: unknown) => void
      let session: Promise<void>

      async function start(rebuild = false) {
        const next = new Promise<GpuLease | null>((resolve, reject) => {
          rejectSession = reject
          notify = (state) => {
            if (state.status === 'ready') {
              attempts += state.attempts.length
              if (state.lease.generation !== attempts)
                reject(new Error('Invalid device generation'))
              else resolve(state.lease)
            } else if (state.status === 'lost') {
              losses.push({ generation: state.generation, reason: state.reason })
            } else {
              const fault = state.attempts.find((a) => a.status === 'failed')
              if (fault) reject(new Error(fault.message))
              else resolve(null)
            }
          }
        })
        if (rebuild) lease.device.destroy()
        else
          session = runGpuSession((state) => notify(state), signal).catch((error) => {
            if (!signal.aborted) rejectSession(error)
          })
        const acquired = await next
        if (!acquired) return false
        if (rebuild && (!lease.signal.aborted || acquired.device === lease.device))
          throw new Error('Lost lease was not replaced')
        lease = acquired
        generations.push(lease.generation)
        const { device } = lease
        device.addEventListener('uncapturederror', (event) => failures.push(event.error.message))
        const format = navigator.gpu.getPreferredCanvasFormat()
        renderer = await createViewport(
          lease,
          format,
          parts.map((p) => p.mesh),
        )
        renderer.update(pose.frames())
        if (!rebuild) camera = fit(await renderer.bounds(), asset.avatar?.front)
        const gpu = canvas.getContext('webgpu')
        if (!gpu) throw new Error('Missing canvas context')
        context = gpu
        context.configure({
          device,
          format,
          alphaMode: 'opaque',
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        })
        return true
      }

      const view = () => project(camera, canvas.width, canvas.height)
      // Copy the same canvas texture that was drawn, before presentation. Include
      // every pixel, omitting only the row padding required for GPU transfers.
      async function draw(next?: Presentation) {
        if (next) options = next
        const { device } = lease
        renderer.update(pose.frames())
        const texture = context.getCurrentTexture()
        renderer.draw(texture.createView(), view(), options)
        const { width, height } = canvas
        const bytesPerRow = Math.ceil(width / 64) * 256
        const read = device.createBuffer({
          size: bytesPerRow * height,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        })
        try {
          const commands = device.createCommandEncoder()
          commands.copyTextureToBuffer({ texture }, { buffer: read, bytesPerRow }, [width, height])
          device.queue.submit([commands.finish()])
          await read.mapAsync(GPUMapMode.READ)
          const data = new Uint8Array(read.getMappedRange())
          const pixels = new Uint8Array(width * height * 4)
          for (let y = 0; y < height; y++) {
            const start = y * bytesPerRow
            pixels.set(data.subarray(start, start + width * 4), y * width * 4)
          }
          return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels)))
        } finally {
          read.destroy()
        }
      }
      async function pick() {
        if (!pointer) throw new Error('No pointer input')
        const sample = await renderer.pick(...pointer)
        pointer = undefined
        if (!sample) return null
        const { part, section } = sample.surface
        const { rig } = parts[part]!
        return {
          ...sample,
          renderer: String(rig.rendererId),
          material: String(rig.materials[section]),
        }
      }
      return {
        summary,
        pose,
        parts,
        start,
        draw,
        pick,
        lastPixel: () => pointer,
        resize,
        async objects() {
          return (await run({ kind: 'objects', ...bundle }, signal)).objects.length
        },
        async fit() {
          camera = fit(await renderer.bounds(), asset.avatar?.front)
        },
        orbitAndZoom() {
          camera = orbit(camera, 0.128, 0)
          camera = zoom(view(), canvas.width / 2, canvas.height / 2, 0.8)
          return camera
        },
        async close() {
          renderer?.destroy()
          context?.unconfigure()
          owner.abort()
          await session
          canvas.remove()
          const original = new Uint8Array(await asset.source.blob.arrayBuffer())
          return {
            failures,
            generations,
            losses,
            changes: changes(workspace.selected!),
            unchanged: original.length === bytes.length && original.every((v, i) => v === bytes[i]),
          }
        },
      }
    },
    { name, bytes: [...bytes] },
  )
  const canvas = page.locator('canvas')
  return {
    handle,
    canvas,
    summary: await handle.evaluate((g) => g.summary),
    async start() {
      const available = await handle.evaluate((g) => g.start())
      if (test.info().project.name === 'webgpu') expect(available).toBe(true)
      return available
    },
    async pick(x: number, y: number) {
      const { width, height } = await canvas.evaluate((e) => ({
        width: e.clientWidth,
        height: e.clientHeight,
      }))
      const scale = Math.min(width, height)
      await canvas.click({ position: { x: width / 2 + x * scale, y: height / 2 - y * scale } })
      return handle.evaluate((g) => g.pick())
    },
    async close(rebuilt: boolean) {
      const result = await handle.evaluate((g) => g.close())
      await handle.dispose()
      expect(result.failures).toEqual([])
      expect(result.changes).toEqual([])
      expect(result.unchanged).toBe(true)
      expect(result.generations).toHaveLength(rebuilt ? 2 : 0)
      if (rebuilt) expect(result.generations[1]).toBeGreaterThan(result.generations[0]!)
      expect(result.losses).toEqual(
        rebuilt ? [{ generation: result.generations[0], reason: 'destroyed' }] : [],
      )
      await expect(canvas).toHaveCount(0)
      expect(errors).toEqual([])
    },
  }
}
