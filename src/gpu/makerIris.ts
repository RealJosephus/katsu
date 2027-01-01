import type { Point } from '../scene/camera'
import type { EyeLightFrame, MakerLineSettings } from '../scene/makerEyeLight'
import type { PupilTransforms } from '../scene/makerPupils'
import type { MakerIrisSource } from '../scene/makerIrisBase'
import type { MakerTexture } from '../assets/makerTextures'
import { skinVertexLayout } from './skin'
import { eyeBlend, makerDepth } from './makerLayers'
import { checkVector } from './skinInput'
import { makerSampler, uploadEyeTexture } from './texture'
import type { MakerMesh } from './maker'
import source from './makerIris.wgsl?raw'

type Vector = readonly [number, number, number, number]
interface IrisHighlight {
  readonly map: Uint8Array | MakerTexture
  /** RGB in linear space. Alpha controls highlight strength. */
  readonly color: Vector
  readonly scaleOffset: Vector
}
export interface MakerIris {
  readonly base?: {
    readonly source: MakerIrisSource
    readonly quality: MakerLineSettings['quality']
  }
  readonly tangents: Float32Array
  readonly rotation: number
  readonly expressionST: Vector
  readonly expressionStrength?: number
  readonly highlightStrength?: number
  readonly upper: IrisHighlight
  readonly lower: IrisHighlight
}

export async function createIrisPipeline(device: GPUDevice, foreground = false) {
  const module = device.createShaderModule({ code: source, label: 'Maker iris layers' })
  return device.createRenderPipelineAsync({
    label: 'Maker iris base color',
    layout: 'auto',
    vertex: {
      module,
      entryPoint: 'project',
      buffers: [
        skinVertexLayout,
        { arrayStride: 8, attributes: [{ shaderLocation: 2, offset: 0, format: 'float32x2' }] },
        { arrayStride: 16, attributes: [{ shaderLocation: 3, offset: 0, format: 'float32x4' }] },
      ],
    },
    fragment: {
      module,
      entryPoint: 'baseColor',
      targets: [{ format: 'rgba16float', blend: eyeBlend }],
    },
    primitive: { frontFace: 'ccw', cullMode: foreground ? 'back' : 'none' },
    // Even a fully transparent iris fragment masks later front hair.
    depthStencil: makerDepth('eye'),
  })
}

/** Some heads list the whole face palette on each rigid iris. Use its one
 * weighted slot for the tangent frame, just as the skin pass does. */
export async function bindIris(
  device: GPUDevice,
  pipeline: GPURenderPipeline,
  mesh: MakerMesh,
  iris: MakerIris,
  texture: (bytes: Uint8Array, linear: boolean) => Promise<GPUTextureView>,
  marks: ReadonlyMap<string, GPUTextureView>,
  own: <T extends { destroy(): void }>(resource: T) => T,
  highlight: (image: MakerTexture) => GPUTextureView,
  painted: GPUTextureView | undefined,
  shade?: Point,
) {
  const surface = mesh.surfaces[0]
  if (
    !surface ||
    !!surface.albedo === !!painted ||
    (surface.albedo && !(surface.albedo instanceof Uint8Array) && surface.albedo.repeat) ||
    surface.mask ||
    surface.palette ||
    mesh.surfaces.length !== 1
  )
    throw new Error('Unsupported Maker iris assembly')
  const count = mesh.positions.length / 3
  checkVector(iris.tangents, count * 4, 'iris tangents')
  const joint = mesh.joints[mesh.weights.indexOf(1)]
  if (joint === undefined) throw new Error('Missing Maker iris joint')
  for (let i = 0; i < iris.tangents.length; i += 4) {
    let rigid = false
    for (let j = i; j < i + 4; j++) {
      if (mesh.weights[j] === 0) continue
      if (rigid || mesh.weights[j] !== 1 || mesh.joints[j] !== joint)
        throw new Error('Non-rigid Maker iris')
      rigid = true
    }
    if (!rigid) throw new Error('Missing Maker iris weight')
    const t = iris.tangents
    if (Math.abs(t[i + 3]!) !== 1 || !Math.hypot(t[i]!, t[i + 1]!, t[i + 2]!))
      throw new Error('Invalid iris tangent frame')
  }
  const angle = -2 * Math.PI * iris.rotation
  const { expressionStrength = 1, highlightStrength = 1 } = iris
  if ([expressionStrength, highlightStrength].some((v) => !Number.isFinite(v) || v < 0 || v > 1))
    throw new RangeError('Invalid Maker iris strength')
  const data = new Float32Array(92)
  const offset = joint * 16
  data.set(mesh.inverseBind.subarray(offset, offset + 16), 32)
  data.set(
    [
      Math.cos(angle),
      Math.sin(angle),
      expressionStrength,
      highlightStrength,
      ...surface.scaleOffset,
      ...iris.expressionST,
      ...iris.upper.scaleOffset,
      ...iris.lower.scaleOffset,
      ...iris.upper.color,
      ...iris.lower.color,
    ],
    52,
  )
  if (shade) data.set(shade, 80)
  data[83] =
    Number(!(surface.albedo instanceof Uint8Array)) +
    2 * Number(!(iris.upper.map instanceof Uint8Array)) +
    4 * Number(!(iris.lower.map instanceof Uint8Array))
  checkVector(data, 92, 'iris parameters')
  const uniform = own(
    device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }),
  )
  const tangents = own(
    device.createBuffer({
      size: iris.tangents.byteLength,
      usage: GPUBufferUsage.VERTEX,
      mappedAtCreation: true,
    }),
  )
  new Float32Array(tangents.getMappedRange()).set(iris.tangents)
  tangents.unmap()
  const sampler = makerSampler(device, false, surface.maxAnisotropy)
  const base =
    painted ??
    (surface.albedo instanceof Uint8Array
      ? await texture(surface.albedo, false)
      : own(uploadEyeTexture(device, surface.albedo!)).view)
  const layer = (map: IrisHighlight['map']) =>
    map instanceof Uint8Array ? texture(map, true) : highlight(map)
  const upper = await layer(iris.upper.map)
  const lower = await layer(iris.lower.map)
  const groups = new Map<string | undefined, GPUBindGroup>()
  function bind(mark: GPUTextureView) {
    return device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniform } },
        { binding: 1, resource: sampler },
        { binding: 2, resource: base },
        { binding: 3, resource: upper },
        { binding: 4, resource: lower },
        { binding: 5, resource: mark },
      ],
    })
  }
  groups.set(undefined, bind(base))
  for (const [name, view] of marks) groups.set(name, bind(view))
  return (
    pass: GPURenderPassEncoder,
    clip: Float32Array,
    world: Float32Array,
    position: Point | undefined,
    name: string | undefined,
    pupil?: PupilTransforms,
    frame?: EyeLightFrame,
  ) => {
    if (!!frame !== !!shade) throw new Error('Inconsistent Maker iris lighting')
    const group = groups.get(name)
    if (!group) throw new Error('Unbound Maker iris expression')
    if (name !== undefined && !position)
      throw new Error('Missing Maker camera position for iris expression')
    data.set(clip)
    data.set(world.subarray(offset, offset + 16), 16)
    if (position) data.set(position, 48)
    data[51] = Number(name !== undefined)
    if (pupil?.rotation !== undefined && !Number.isFinite(pupil.rotation))
      throw new RangeError('Invalid Maker pupil rotation')
    const turn = pupil?.rotation === undefined ? angle : -2 * Math.PI * pupil.rotation
    data[52] = Math.cos(turn)
    data[53] = Math.sin(turn)
    if (frame) {
      data.set(frame.direction, 84)
      data[87] = 1
      data.set(frame.gain, 88)
    }
    // The projected expression at 60 follows the camera independently.
    data.set(pupil?.base ?? surface.scaleOffset, 56)
    data.set(pupil?.upper ?? iris.upper.scaleOffset, 64)
    data.set(pupil?.lower ?? iris.lower.scaleOffset, 68)
    if (pupil) checkVector(data.subarray(56, 72), 16, 'pupil transforms')
    device.queue.writeBuffer(uniform, 0, data)
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, group)
    pass.setVertexBuffer(2, tangents)
  }
}
