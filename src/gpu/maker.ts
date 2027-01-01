import { bindIris, createIrisPipeline, type MakerIris } from './makerIris'
import { createIrisPainter } from './makerIrisBase'
import type { MakerIrisSource } from '../scene/makerIrisBase'
import { createHairBindings, createHairPipelines, type HairBinding } from './makerHair'
import { createItemBindings, createItemPipelines, type ItemBinding } from './makerItem'
import { createGlassBindings, createGlassPipeline, type GlassBinding } from './makerGlass'
import type { MakerGlass } from '../scene/makerGlass'
import { rotatingLine, type MakerItemMaterial } from '../scene/makerItem'
import { makerRimColor, type MakerHair, type MakerEnvironment } from '../scene/makerHair'
import {
  createEmblemPipeline,
  createMakerLayers,
  eyeStencil,
  makerDepthFormat,
  passFor,
} from './makerLayers'
import { createShadowPass, type MakerShadowAtlas } from './makerShadows'
import {
  createEyeLighting,
  makerAnisotropy,
  makerShadow,
  type MakerDirectLight,
  type MakerLineSettings,
} from '../scene/makerEyeLight'
import { foregroundQueue, type MakerLayer, type MakerForeground } from '../scene/makerForeground'
import type { Point } from '../scene/camera'
import { makerFrustum } from '../scene/makerCamera'
import { wardrobeWorldBounds, type WardrobeBounds } from '../scene/wardrobeBounds'
import type { PupilTransforms } from '../scene/makerPupils'
import type { EyeTexture } from '../assets/makerEyes'
import { eyeTransform, type EyeSelection } from '../scene/makerEyes'
import { makerSampler, uploadEyeTexture, uploadMakerTexture } from './texture'
import type { MakerTexture } from '../assets/makerTextures'
import { highlightWeights, type HighlightSelection } from '../scene/sliderHighlight'
import type { FaceDelta } from '../scene/makerFace'
import { createSkinPipeline, skinVertexLayout, type SkinSource, type SkinPart } from './skin'
import { checkVector } from './skinInput'
import type { MakerSkinDetail, MakerSkinMaterial, MakerSkinResponse } from '../scene/makerSkin'
import { createSkinBindings, createSkinLighting, type SkinBinding } from './makerSkin'
import type { MakerGarmentMaterial } from '../scene/makerGarment'
import type { MakerGarmentSource } from '../scene/makerGarmentBase'
import { createGarmentPainter } from './makerGarmentBase'
import { createGarmentBindings, createGarmentLighting, type GarmentBinding } from './makerGarment'
import type { MakerSkinSource } from '../scene/makerSkinBase'
import { createSkinPainter } from './makerSkinBase'
import { createScleraPainter } from './makerSclera'
import type { MakerScleraSource } from '../scene/makerSclera'
import { createScreenShadows } from './makerLit'
import cameraSource from './makerView.wgsl?raw'
import surfaceSource from './makerSurface.wgsl?raw'
import source from './maker.wgsl?raw'

type Color = readonly [number, number, number, number]
const surfaceFloats = 32

export interface MakerScene {
  readonly position: Point
  /** Source transforms for skins whose roots remain local to the prefab.
   * Mesh slots keep PathIDs from distinct files in separate namespaces. */
  readonly sourceTransforms?: ReadonlyMap<number, ReadonlyMap<bigint, Float64Array>>
  /** Scene time including editor offset for animated material masks. */
  readonly seconds?: number
  readonly screenShadow?: GPUTexture
  /** Linear light color active before the first forward pass. Omit when
   * the camera starts with the current directional light already bound. */
  readonly initialLight?: Point
}

interface MakerChannelCoverage {
  readonly castShadows: boolean
  /** Independent red and green clip controls from the material. */
  readonly channels: readonly [number, number]
  readonly mask?: {
    readonly image: MakerTexture
    /** Existing linear masks default to linear sampling. Archive masks
     * must explicitly bind the color space of their texture. */
    readonly colorSpace?: 'linear' | 'srgb'
    readonly scaleOffset: Color
    readonly maxAnisotropy: number
  }
}

export type MakerSkinCoverage = MakerChannelCoverage
export type MakerClothingCoverage =
  | (MakerChannelCoverage & { readonly kind: 'garment' })
  | { readonly kind: 'emblem'; readonly castShadows: boolean; readonly receiveShadows: boolean }

// Shared by the camera and depth-only passes in makerSurface.wgsl.
const coverageMode = { skin: 1, garment: 2, emblem: 3, eye: 4 } as const

/** Resolved material inputs for the base color pass. PNGs have a top-left
 * origin. Palette maps and two-channel clothing coverage are linear data. */
export interface MakerSurface {
  readonly indices: Uint32Array
  readonly queue: number
  /** Resolved from the material and its renderer, never from queue number alone. */
  readonly layer?: MakerLayer
  readonly hair?: MakerHair
  readonly item?: MakerItemMaterial
  readonly glass?: MakerGlass
  /** Garments use main alpha in addition to the mask. An unbound main
   * slot without a painted base defaults to white for garments and clear for emblems. */
  readonly clothingCoverage?: MakerClothingCoverage
  readonly garment?: MakerGarmentMaterial
  readonly skinCoverage?: MakerSkinCoverage
  readonly skin?: MakerSkinMaterial
  readonly tint: Color
  /** Linear shadow color of a lit eye material, independent of face makeup. */
  readonly shadowColor?: Point
  /** The eye-white program has its own single-sided alpha caster.
   * Its renderer switch differs between head prefabs. */
  readonly castEyeShadows?: boolean
  /** The fallback caster covers the complete mesh, even at zero opacity. */
  readonly castSolidShadows?: boolean
  /** Reuse one binding object for the left and right white of the eye. */
  readonly sclera?: {
    readonly base: MakerScleraSource
    readonly quality: MakerLineSettings['quality']
  }
  readonly scaleOffset: Color
  /** PNG in display row order or an archive texture starting at V=0.
   * An unassigned nose slot uses transparent black. */
  readonly albedo?: Uint8Array | MakerTexture
  /** Effective filter after the scene quality override. */
  readonly maxAnisotropy?: number
  readonly palette?: { readonly map: Uint8Array; readonly second: Color; readonly third: Color }
  readonly mask?: Uint8Array
}

export interface MakerMesh extends SkinSource {
  readonly name: string
  readonly culling?: WardrobeBounds
  readonly iris?: MakerIris
  /** Explicit makeup coordinates for the base pass. A lit face provides this in its third overlay. */
  readonly eyeShadow?: {
    readonly uv: Float32Array
    readonly map: EyeTexture
    readonly color: Color
  }
  readonly highlight?: boolean
  readonly bones: readonly number[]
  readonly uv: Float32Array
  readonly delta?: Float32Array
  readonly normalDelta?: Float32Array
  readonly surfaces: readonly MakerSurface[]
}

interface Part {
  iris?: (source: MakerIrisSource) => void
  sclera?: (source: MakerScleraSource) => void
  coverage?: Map<number, GPUBuffer>
  skinBases?: Map<number, (source: MakerSkinSource) => void>
  skinLighting?: Map<number, SkinBinding>
  garmentBases?: Map<number, (source: MakerGarmentSource) => void>
  eyelineShadow?: GPUBuffer
  slot: number
  skin: SkinPart
  mesh: MakerMesh
  uv: GPUBuffer
  shadow?: { uv: GPUBuffer; group: GPUBindGroup }
  joints: Float32Array<ArrayBuffer>
  weighted: Uint8Array
  pose?: { world: readonly Float64Array[]; morph: FaceDelta; revision: number }
  overlay?: { colors: GPUBuffer; paint: ReturnType<typeof highlightWeights> }
}

interface Command {
  part: Part
  group:
    | GPUBindGroup
    | Awaited<ReturnType<typeof bindIris>>
    | HairBinding
    | SkinBinding
    | GarmentBinding
    | ItemBinding
    | GlassBinding
    | { emblem: GPURenderPipeline; group: GPUBindGroup }
  indices: GPUBuffer
  count: number
  queue: number
  layer: MakerLayer | undefined
  caster?: { pipeline: GPURenderPipeline; material: GPUBindGroup | undefined }
}

function shadowBinding(pipeline: GPURenderPipeline | undefined, material?: GPUBindGroup) {
  if (!pipeline) throw new Error('Missing Maker caster pipeline')
  return { pipeline, material }
}

/** A turn can replace the whole world array while moving only the eyes.
 * Reuse a part's stream exactly when its GPU matrices and morph still match. */
function updatePose(part: Part, world: readonly Float64Array[], morph: FaceDelta) {
  const previous = part.pose
  let reuse = previous?.morph === morph
  if (previous?.world !== world) {
    // A missing joint or rejected deformation must not leave the previous
    // revision associated with a partially overwritten palette.
    delete part.pose
    for (const [slot, index] of part.mesh.bones.entries()) {
      if (index === -1) continue
      const matrix = world[index]
      if (!matrix || matrix.length !== 16) throw new Error('Missing Maker bone: ' + index)
      // Clothing may list the entire body rig while using only a few slots.
      if (!part.weighted[slot]) continue
      const offset = slot * 16
      if (reuse) {
        for (let i = 0; i < 16; i++) {
          if (!Object.is(part.joints[offset + i], Math.fround(matrix[i]!))) {
            reuse = false
            break
          }
        }
        if (reuse) continue
      }
      part.joints.set(matrix, offset)
    }
  }
  return reuse ? previous?.revision : undefined
}

/** Use the shared compute skin stream. Base color consumes the same
 * world-space vertices as geometry inspection and readback. */
export async function createMakerRenderer(
  device: GPUDevice,
  format: GPUTextureFormat,
  meshes: readonly MakerMesh[],
  signal?: AbortSignal,
  eyeTextures?: ReadonlyMap<string, EyeTexture>,
  environment?: MakerEnvironment,
) {
  signal?.throwIfAborted()
  if (!meshes.length) throw new Error('Empty Maker model')
  const module = device.createShaderModule({
    code: cameraSource + surfaceSource + source,
    label: 'Maker base color',
  })
  const layers = new Set<MakerLayer>()
  const lighting = environment && createEyeLighting(environment)
  let hasHair = false
  let hasItem = false
  let hasGlass = false
  const animatedItems = new Set<number>()
  let hasCutouts = false
  let hasSolidCaster = false
  let litEmblem = false
  let litGarment = false
  let litSkin = false
  let paintSkin = false
  let paintSclera = false
  let paintGarment = false
  for (const [slot, mesh] of meshes.entries()) {
    if (mesh.surfaces.some((surface) => surface.layer === 'eyelineShadow')) {
      const [line, shadow] = mesh.surfaces
      if (
        mesh.surfaces.length !== 2 ||
        line?.layer !== 'eyeline' ||
        shadow?.layer !== 'eyelineShadow' ||
        line.indices.length !== shadow.indices.length ||
        line.indices.some((value, i) => value !== shadow.indices[i])
      )
        throw new Error('Unmatched Maker eyeline shadow')
    }
    for (const {
      layer,
      castEyeShadows,
      castSolidShadows,
      sclera,
      shadowColor,
      hair,
      item,
      glass,
      skinCoverage,
      clothingCoverage,
      garment,
      skin: material,
      albedo,
      mask,
      palette,
    } of mesh.surfaces) {
      if (sclera) {
        if (layer !== 'sclera' || mesh.surfaces.length !== 1 || albedo || mask || palette || hair)
          throw new Error('Invalid Maker sclera surface')
        paintSclera = true
      }
      if (glass) {
        if (
          !mesh.basis ||
          mesh.iris ||
          mesh.eyeShadow ||
          !environment ||
          layer ||
          hair ||
          item ||
          skinCoverage ||
          clothingCoverage ||
          garment ||
          material ||
          mask ||
          palette ||
          castSolidShadows === undefined
        )
          throw new Error('Missing or incompatible Maker glass inputs')
        hasGlass = true
      }
      if (castSolidShadows !== undefined) {
        if (typeof castSolidShadows !== 'boolean' || (!glass && layer !== 'nose'))
          throw new Error('Invalid Maker solid shadow caster')
        if (castSolidShadows) hasSolidCaster = true
      }
      if (castEyeShadows !== undefined) {
        if (
          typeof castEyeShadows !== 'boolean' ||
          (layer !== 'brow' &&
            layer !== 'eyeline' &&
            layer !== 'eyelineShadow' &&
            layer !== 'sclera') ||
          (!albedo && !sclera) ||
          albedo instanceof Uint8Array ||
          mask ||
          palette ||
          hair
        )
          throw new Error('Invalid Maker eye shadow caster')
        if (castEyeShadows) hasCutouts = true
      }
      if (item) {
        if (
          !mesh.basis ||
          mesh.iris ||
          mesh.eyeShadow ||
          !environment?.item ||
          hair ||
          material ||
          skinCoverage ||
          layer ||
          palette ||
          mask
        )
          throw new Error('Missing or incompatible Maker item inputs')
        hasItem = true
        if (rotatingLine(item)) animatedItems.add(slot)
      }
      if (material) {
        if (
          !skinCoverage ||
          !mesh.basis ||
          mesh.eyeShadow ||
          !environment?.skin ||
          !!material.base === !!albedo ||
          albedo instanceof Uint8Array
        )
          throw new Error('Missing or incompatible Maker skin inputs')
        litSkin = true
        if (material.base) paintSkin = true
      }
      if (garment) {
        if (
          !mesh.basis ||
          clothingCoverage?.kind !== 'garment' ||
          !environment?.garment ||
          (garment.base && albedo)
        )
          throw new Error('Missing or incompatible Maker garment inputs')
        litGarment = true
        if (garment.base) paintGarment = true
      }
      const clip = clothingCoverage ?? skinCoverage
      if (clip) {
        if (
          layer ||
          hair ||
          item ||
          mesh.iris ||
          mask ||
          palette ||
          typeof clip.castShadows !== 'boolean' ||
          (clothingCoverage &&
            (skinCoverage || material || mesh.eyeShadow || albedo instanceof Uint8Array))
        )
          throw new Error(
            clothingCoverage ? 'Invalid Maker clothing coverage' : 'Invalid Maker skin coverage',
          )
        if (clothingCoverage?.kind === 'emblem') {
          if (
            'mask' in clip ||
            'channels' in clip ||
            typeof clothingCoverage.receiveShadows !== 'boolean'
          )
            throw new Error('Invalid Maker emblem coverage')
          litEmblem = !!environment
        } else {
          const inputs = skinCoverage ?? clothingCoverage
          const map = inputs?.mask
          if (
            (clothingCoverage && clothingCoverage.kind !== 'garment') ||
            inputs?.channels?.length !== 2 ||
            (map &&
              (!map.image ||
                (map.colorSpace ?? 'linear') !== (map.image.srgb ? 'srgb' : 'linear') ||
                map.scaleOffset.length !== 4))
          )
            throw new Error(
              skinCoverage ? 'Invalid Maker skin coverage' : 'Invalid Maker garment coverage',
            )
        }
        hasCutouts = true
      }
      if (hair) {
        if (!mesh.basis || mesh.iris || mesh.eyeShadow || !environment?.hair)
          throw new Error('Missing or incompatible Maker hair inputs')
        hasHair = true
      }
      if (
        !!shadowColor !== (!!lighting && passFor(layer) === 'eye') ||
        (lighting && mesh.iris && !layer)
      )
        throw new Error('Inconsistent Maker eye lighting')
      if (!layer) continue
      if ((layer === 'iris') !== !!mesh.iris || mesh.eyeShadow)
        throw new Error('Incompatible Maker foreground material')
      layers.add(layer)
    }
  }
  const [skin, pipelines, overlay, display, irisPipeline] = await Promise.all([
    createSkinPipeline(device),
    createMakerLayers(device, module, layers),
    meshes.some((m) => m.highlight)
      ? device.createRenderPipelineAsync({
          label: 'Maker bone highlights',
          layout: 'auto',
          vertex: {
            module,
            entryPoint: 'projectHighlight',
            buffers: [
              skinVertexLayout,
              {
                arrayStride: 4,
                attributes: [{ shaderLocation: 2, offset: 0, format: 'unorm8x4' }],
              },
            ],
          },
          fragment: {
            module,
            entryPoint: 'highlight',
            targets: [
              {
                format: 'rgba16float',
                blend: {
                  color: { srcFactor: 'one', dstFactor: 'one' },
                  alpha: { srcFactor: 'zero', dstFactor: 'one' },
                },
              },
            ],
          },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
          depthStencil: {
            format: makerDepthFormat,
            depthWriteEnabled: false,
            depthCompare: 'always',
          },
        })
      : undefined,
    device.createRenderPipelineAsync({
      label: 'Maker linear composite',
      layout: 'auto',
      vertex: { module, entryPoint: 'screen' },
      fragment: {
        module,
        entryPoint: 'present',
        constants: {
          encodeOutput: format.endsWith('-srgb') ? 0 : 1,
          halfOutput: Number(format === 'rgba16float'),
        },
        targets: [{ format }],
      },
    }),
    meshes.some((m) => m.iris) ? createIrisPipeline(device, layers.has('iris')) : undefined,
  ])
  const resources = new Set<{ destroy(): void }>()
  function own<T extends { destroy(): void }>(item: T) {
    resources.add(item)
    return item
  }
  let disposed = false
  let depth: GPUTexture | undefined
  let linear: GPUTexture | undefined
  let result: GPUBindGroup | undefined
  function destroy() {
    if (disposed) return
    disposed = true
    depth?.destroy()
    linear?.destroy()
    for (const resource of resources) resource.destroy()
    resources.clear()
  }
  const queue = device.queue
  function buffer(data: Float32Array | Uint32Array, usage: number) {
    const b = own(device.createBuffer({ size: data.byteLength, usage, mappedAtCreation: true }))
    new Uint8Array(b.getMappedRange()).set(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    )
    b.unmap()
    return b
  }
  const sampled = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
  let white: GPUTextureView | undefined
  async function texture(bytes: Uint8Array | undefined, linear: boolean) {
    if (!bytes) {
      if (!white) {
        const tex = own(
          device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: sampled }),
        )
        queue.writeTexture({ texture: tex }, Uint8Array.of(255, 255, 255, 255), {}, [1, 1])
        white = tex.createView()
      }
      return white
    }
    signal?.throwIfAborted()
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (
      bytes.byteLength < 24 ||
      data.getUint32(0) !== 0x89504e47 ||
      data.getUint32(4) !== 0x0d0a1a0a
    )
      throw new Error('Expected PNG surface')
    const width = data.getUint32(16),
      height = data.getUint32(20)
    if (!width || !height || Math.max(width, height) > device.limits.maxTextureDimension2D)
      throw new Error('Invalid character texture dimensions')
    const image = await createImageBitmap(new Blob([bytes.slice()], { type: 'image/png' }), {
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    })
    try {
      signal?.throwIfAborted()
      if (image.width !== width || image.height !== height) throw new Error('Inconsistent PNG size')
      const tex = own(
        device.createTexture({
          size: [width, height],
          format: linear ? 'rgba8unorm' : 'rgba8unorm-srgb',
          usage: sampled | GPUTextureUsage.RENDER_ATTACHMENT,
        }),
      )
      queue.copyExternalImageToTexture({ source: image }, { texture: tex }, [width, height])
      return tex.createView()
    } finally {
      image.close()
    }
  }
  const parts: Part[] = [],
    commands: Command[] = []
  let version = 0
  try {
    const cameraData = new Float32Array(60)
    const renderClip = cameraData.subarray(0, 16)
    if (environment) cameraData.set(environment.rampST, 24)
    const emblemShadow = environment?.emblemShadow ?? ([0, 0, 0, 0] as const)
    const emblemShade = litEmblem ? makerShadow(emblemShadow) : undefined
    if (litEmblem) cameraData.set(emblemShadow, 52)
    const hairSettings = hasHair ? environment?.hair : undefined
    const skinSettings = litSkin ? environment?.skin : undefined
    const itemSettings = hasItem ? environment?.item : undefined
    const garmentSettings = litGarment ? environment?.garment : undefined
    // These are scene globals even when a model uses several programs.
    const ink = skinSettings ?? itemSettings ?? garmentSettings
    const settings = ink ?? hairSettings
    if (settings) {
      const { lineWidth, quality } = settings
      if (
        lineWidth < 0 ||
        !Number.isFinite(Math.fround(lineWidth)) ||
        [hairSettings, itemSettings, garmentSettings].some(
          (s) => s && (s.lineWidth !== lineWidth || s.quality !== quality),
        )
      )
        throw new RangeError('Inconsistent Maker line settings')
      cameraData[31] = lineWidth
    }
    if (hairSettings && environment) cameraData.set(makerRimColor(environment.ambientShadow), 32)
    if (ink && lighting) {
      if (
        [itemSettings, garmentSettings].some(
          (s) => s && (s.line.length !== 4 || s.line.some((c, i) => ink.line[i] !== c)),
        )
      )
        throw new RangeError('Inconsistent Maker line color')
      const controls = new Float32Array([
        ...ink.line,
        skinSettings?.faceNormal ?? 0,
        skinSettings?.faceShadow ?? 0,
      ])
      checkVector(controls, 6, 'line and face settings')
      cameraData.set(lighting.shadow, 40)
      cameraData.set(controls, 44)
    }
    const cameraBuffer = () =>
      own(
        device.createBuffer({
          size: cameraData.byteLength,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        }),
      )
    const camera = cameraBuffer()
    const overlayView =
      overlay &&
      device.createBindGroup({
        layout: overlay.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: camera } }],
      })
    const sampler = makerSampler(device, true)
    function shadowGroup(color: Color, map: GPUTextureView, filter: GPUSampler) {
      const tint = Float32Array.from(color)
      checkVector(tint, 4, 'eye shadow color')
      return device.createBindGroup({
        layout: pipelines.shadow,
        entries: [
          { binding: 0, resource: { buffer: buffer(tint, GPUBufferUsage.UNIFORM) } },
          { binding: 1, resource: filter },
          { binding: 2, resource: map },
        ],
      })
    }
    const neutral = await texture(undefined, true)
    let clear: GPUTextureView | undefined
    const ramp =
      environment && own(uploadMakerTexture(device, environment.ramp, environment.rampAnisotropy))
    const bindView = (camera: GPUBuffer) =>
      device.createBindGroup({
        layout: pipelines.camera,
        entries: [
          { binding: 0, resource: { buffer: camera } },
          { binding: 2, resource: ramp?.sampler ?? sampler },
          { binding: 3, resource: ramp?.view ?? neutral },
        ],
      })
    const view = bindView(camera)
    let initial: { buffer: GPUBuffer; view: GPUBindGroup } | undefined
    const noShadow = shadowGroup([0, 0, 0, 0], neutral, sampler)
    const screenShadows = settings || litEmblem ? createScreenShadows(device, neutral) : undefined
    const [
      skinPainter,
      irisPainter,
      scleraPainter,
      garmentPainter,
      hairPipelines,
      skinLighting,
      itemPipelines,
      glassPipeline,
      emblemPipeline,
      garmentPipelines,
    ] = await Promise.all([
      paintSkin ? createSkinPainter(device) : undefined,
      meshes.some((m) => m.iris?.base) ? createIrisPainter(device) : undefined,
      paintSclera ? createScleraPainter(device) : undefined,
      paintGarment ? createGarmentPainter(device) : undefined,
      hasHair && screenShadows
        ? createHairPipelines(device, pipelines.camera, screenShadows.layout)
        : undefined,
      litSkin && screenShadows
        ? createSkinLighting(device, pipelines.camera, pipelines.surface, screenShadows.layout)
        : undefined,
      hasItem && screenShadows
        ? createItemPipelines(device, pipelines.camera, screenShadows.layout)
        : undefined,
      hasGlass ? createGlassPipeline(device, pipelines.camera) : undefined,
      litEmblem && screenShadows
        ? createEmblemPipeline(device, pipelines.camera, pipelines.surface, screenShadows.layout)
        : undefined,
      litGarment && screenShadows
        ? createGarmentLighting(device, pipelines.camera, pipelines.surface, screenShadows.layout)
        : undefined,
    ])
    const bindSkin =
      skinLighting && skinSettings
        ? createSkinBindings(device, skinLighting, skinSettings, buffer, own)
        : undefined
    const bindGarment =
      garmentPipelines && garmentSettings
        ? createGarmentBindings(device, garmentPipelines, garmentSettings, buffer, own)
        : undefined
    const bindGlass =
      glassPipeline && environment
        ? createGlassBindings(device, glassPipeline, environment, buffer, own)
        : undefined
    const bindItem =
      itemPipelines && itemSettings && environment
        ? createItemBindings(
            device,
            itemPipelines,
            itemSettings,
            makerRimColor(environment.ambientShadow, 'item'),
            buffer,
            own,
          )
        : undefined
    const scleras = new Map<
      NonNullable<MakerSurface['sclera']>,
      ReturnType<NonNullable<typeof scleraPainter>>
    >()
    const caster =
      hairPipelines || hasCutouts || itemPipelines || hasSolidCaster
        ? own(
            await createShadowPass(
              device,
              hairPipelines,
              hasCutouts ? { module, material: pipelines.surface } : undefined,
              itemPipelines,
              hasSolidCaster,
            ),
          )
        : undefined
    const bindHair =
      hairPipelines && hairSettings
        ? createHairBindings(device, hairPipelines, hairSettings, neutral, buffer, own)
        : undefined
    const marks = new Map<string, GPUTextureView>()
    const highlights = new Map<MakerTexture, GPUTextureView>()
    function highlight(image: MakerTexture) {
      if (image.repeat) throw new Error('Unsupported Maker highlight wrap mode')
      let view = highlights.get(image)
      if (!view) {
        view = own(uploadMakerTexture(device, image)).view
        highlights.set(image, view)
      }
      return view
    }
    const specials = new Map<string, GPUBindGroup>()
    const motion =
      eyeTextures &&
      own(
        device.createBuffer({
          size: surfaceFloats * 4,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        }),
      )
    if (motion && eyeTextures) {
      const params = new Uint32Array(surfaceFloats)
      params[17] = 1
      queue.writeBuffer(motion, 0, params)
      for (const [name, image] of eyeTextures) {
        const loaded = own(uploadEyeTexture(device, image))
        if (!image.repeat) marks.set(name, loaded.view)
        specials.set(
          name,
          device.createBindGroup({
            layout: pipelines.surface,
            entries: [
              { binding: 0, resource: { buffer: motion } },
              { binding: 1, resource: loaded.sampler },
              { binding: 2, resource: loaded.view },
              { binding: 3, resource: neutral },
              { binding: 4, resource: neutral },
              { binding: 5, resource: sampler },
            ],
          }),
        )
      }
    }
    for (const [slot, mesh] of meshes.entries()) {
      signal?.throwIfAborted()
      const count = mesh.positions.length / 3
      checkVector(mesh.uv, count * 2, 'texture coordinates')
      const weighted = new Uint8Array(mesh.bones.length)
      for (const [i, weight] of mesh.weights.entries()) {
        if (!weight) continue
        const joint = mesh.joints[i]!
        const bone = mesh.bones[joint]
        if (bone === undefined || !Number.isInteger(bone) || bone < 0)
          throw new Error('Missing weighted Maker bone')
        weighted[joint] = 1
      }
      if (!mesh.surfaces.length) throw new Error('Missing Maker surface')
      const part: Part = {
        slot,
        skin: own(skin.prepare(mesh, signal)),
        mesh,
        uv: buffer(mesh.uv, GPUBufferUsage.VERTEX),
        joints: new Float32Array(mesh.bones.length * 16),
        weighted,
      }
      if (mesh.eyeShadow) {
        const { uv, color, map } = mesh.eyeShadow
        if (mesh.iris || mesh.surfaces.length !== 1 || mesh.surfaces[0]!.palette || map.repeat)
          throw new Error('Incompatible Maker eye shadow surface')
        checkVector(uv, count * 2, 'eye shadow coordinates')
        const image = own(uploadEyeTexture(device, map))
        part.shadow = {
          uv: buffer(uv, GPUBufferUsage.VERTEX),
          group: shadowGroup(color, image.view, image.sampler),
        }
      }
      if (mesh.highlight) {
        const colors = own(
          device.createBuffer({
            size: count * 4,
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
          }),
        )
        part.overlay = { colors, paint: highlightWeights(mesh) }
      }
      parts.push(part)
      for (const [surfaceIndex, surface] of mesh.surfaces.entries()) {
        const {
          hair,
          item,
          glass,
          queue,
          tint,
          shadowColor,
          albedo,
          maxAnisotropy,
          scaleOffset,
          palette,
          mask,
          skinCoverage,
          clothingCoverage,
          indices,
          layer,
        } = surface
        if (!indices.length || indices.length % 3 || indices.some((index) => index >= count))
          throw new Error('Invalid Maker triangles')
        if (!Number.isFinite(queue) || (palette && albedo && layer !== 'frontHair'))
          throw new Error('Invalid Maker surface')
        if (
          (layer === 'eyelineShadow' && !albedo) ||
          ((layer === 'nose' || layer === 'eyelineShadow') && (mask || palette))
        )
          throw new Error('Invalid Maker face layer')
        if (
          maxAnisotropy !== undefined &&
          ((!albedo && !mesh.iris?.base) ||
            mask ||
            palette ||
            (!clothingCoverage && layer !== 'nose' && passFor(layer) !== 'eye'))
        )
          throw new Error('Incompatible Maker surface sampler')
        if (glass) {
          if (!bindGlass) throw new Error('Missing Maker glass pipeline')
          commands.push({
            part,
            group: bindGlass(surface, glass),
            ...(surface.castSolidShadows && { caster: shadowBinding(caster?.solidDepth) }),
            indices: buffer(indices, GPUBufferUsage.INDEX),
            count: indices.length,
            queue,
            layer,
          })
          continue
        }
        if (hair || item) {
          const group =
            hair && bindHair && lighting
              ? bindHair(surface, hair, lighting.tint(hair.shadow), count)
              : item && bindItem?.(surface, item)
          if (!group) throw new Error('Missing Maker material pipeline')
          commands.push({
            part,
            group,
            ...(group.castShadows && {
              caster: shadowBinding(item ? caster?.itemDepth : caster?.hairDepth, group.group),
            }),
            indices: buffer(indices, GPUBufferUsage.INDEX),
            count: indices.length,
            queue,
            layer,
          })
          continue
        }
        const shade = shadowColor && lighting?.tint(shadowColor)
        if (mesh.iris && irisPipeline) {
          const base = mesh.iris.base
          const painted = base && irisPainter && own(irisPainter(base.source, base.quality))
          if (painted) part.iris = painted.update
          const group = await bindIris(
            device,
            irisPipeline,
            mesh,
            mesh.iris,
            texture,
            marks,
            own,
            highlight,
            painted?.texture.createView(),
            shade,
          )
          commands.push({
            part,
            group,
            indices: buffer(indices, GPUBufferUsage.INDEX),
            count: indices.length,
            queue,
            layer,
          })
          continue
        }
        const cutout = clothingCoverage ?? skinCoverage
        const emblem = clothingCoverage?.kind === 'emblem' ? clothingCoverage : undefined
        const channels = cutout && 'channels' in cutout ? cutout : undefined
        const params = new Float32Array([
          ...tint,
          ...(palette?.second ?? tint),
          ...(palette?.third ?? tint),
          ...scaleOffset,
          0,
          0,
          0,
          0,
          ...(emblem && emblemShade ? emblemShade : (shade ?? [0, 0, 0])),
          Number(emblem?.receiveShadows ?? false),
          ...(channels?.mask?.scaleOffset ?? [1, 1, 0, 0]),
          ...(channels?.channels ?? [1, 1]),
          0,
          0,
        ])
        checkVector(params, surfaceFloats, 'material parameters')
        const flags = new Uint32Array(params.buffer)
        flags[16] = palette ? 1 : 0
        flags[19] = clothingCoverage
          ? coverageMode[clothingCoverage.kind]
          : skinCoverage
            ? coverageMode.skin
            : surface.castEyeShadows
              ? coverageMode.eye
              : 0
        let color: GPUTextureView
        let filtering = sampler
        if (surface.sclera && scleraPainter) {
          const pair = surface.sclera
          let painted = scleras.get(pair)
          if (!painted) {
            painted = own(scleraPainter(pair.base, pair.quality))
            scleras.set(pair, painted)
          }
          color = painted.texture.createView()
          filtering = makerSampler(device, false, makerAnisotropy(1, pair.quality))
          flags[18] = 1
          part.sclera = painted.update
        } else if (surface.skin?.base && skinPainter && skinSettings) {
          const base = own(skinPainter(surface.skin.base, skinSettings.quality))
          color = base.texture.createView()
          filtering = makerSampler(device, false, makerAnisotropy(1, skinSettings.quality))
          flags[18] = 1
          part.skinBases ??= new Map()
          part.skinBases.set(surfaceIndex, base.update)
        } else if (surface.garment?.base && garmentPainter && garmentSettings) {
          const base = own(garmentPainter(surface.garment.base, garmentSettings.quality))
          color = base.texture.createView()
          filtering = makerSampler(device, false, makerAnisotropy(1, garmentSettings.quality))
          flags[18] = 1
          part.garmentBases ??= new Map()
          part.garmentBases.set(surfaceIndex, base.update)
        } else if (!albedo && (clothingCoverage?.kind === 'emblem' || layer === 'nose')) {
          // A new zero-initialized texture matches the transparent black default.
          clear ??= own(
            device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: sampled }),
          ).createView()
          color = clear
        } else if (!albedo || albedo instanceof Uint8Array) {
          color = await texture(albedo, false)
          if (maxAnisotropy !== undefined) filtering = makerSampler(device, false, maxAnisotropy)
        } else {
          if (mask || palette || layer === 'special')
            throw new Error('Incompatible Maker archive texture')
          const quality = surface.skin
            ? skinSettings?.quality
            : surface.garment
              ? garmentSettings?.quality
              : undefined
          const anisotropy = quality
            ? makerAnisotropy(albedo.anisotropy ?? 1, quality)
            : maxAnisotropy
          const image = own(uploadMakerTexture(device, albedo, anisotropy))
          flags[18] = 1
          color = image.view
          filtering = image.sampler
        }
        const map = channels?.mask
        const loaded = map && own(uploadMakerTexture(device, map.image, map.maxAnisotropy))
        const coverage = loaded?.view ?? (await texture(mask, true))
        const colors = await texture(palette?.map, true)
        const tintBuffer = buffer(
          params,
          GPUBufferUsage.UNIFORM |
            (channels || layer === 'eyelineShadow' ? GPUBufferUsage.COPY_DST : 0),
        )
        if (channels) {
          part.coverage ??= new Map()
          part.coverage.set(surfaceIndex, tintBuffer)
        }
        if (layer === 'eyelineShadow') part.eyelineShadow = tintBuffer
        const group = device.createBindGroup({
          layout: pipelines.surface,
          entries: [
            { binding: 0, resource: { buffer: tintBuffer } },
            { binding: 1, resource: filtering },
            { binding: 2, resource: color },
            { binding: 3, resource: coverage },
            { binding: 4, resource: colors },
            { binding: 5, resource: loaded?.sampler ?? sampler },
          ],
        })
        let binding: Command['group'] = group
        if (surface.skin) {
          const skinGroup = bindSkin!(surface.skin, group, count)
          binding = skinGroup
          part.skinLighting ??= new Map()
          part.skinLighting.set(surfaceIndex, skinGroup)
        } else if (surface.garment) binding = bindGarment!(surface.garment, group)
        else if (emblem && emblemPipeline) binding = { emblem: emblemPipeline, group }
        commands.push({
          part,
          group: binding,
          ...((cutout?.castShadows || surface.castEyeShadows) && {
            caster: shadowBinding(caster?.surfaceDepth, group),
          }),
          ...(surface.castSolidShadows && { caster: shadowBinding(caster?.solidDepth) }),
          indices: buffer(indices, GPUBufferUsage.INDEX),
          count: indices.length,
          queue,
          layer,
        })
      }
    }
    const bounded = parts.flatMap(({ mesh, slot }) =>
      mesh.culling ? [{ slot, bounds: mesh.culling }] : [],
    )
    let order = commands.toSorted((a, b) => a.queue - b.queue)
    const casters = commands.flatMap(({ part, caster, indices, count }) =>
      caster ? [{ part, ...caster, indices, count }] : [],
    )
    let lastForeground: MakerForeground | undefined
    signal?.throwIfAborted()
    function deform(
      part: Part,
      world: readonly Float64Array[],
      face?: ReadonlyMap<number, FaceDelta>,
    ) {
      // The live channels replace the captured expression on this mesh.
      // Unaffected parts retain their compute streams through a blink.
      const morph = face?.get(part.slot) ?? part.mesh
      const { delta, normalDelta } = morph
      const revision = updatePose(part, world, morph) ?? ++version
      const stream = part.skin.deform(
        {
          revision,
          world: part.joints,
          ...(delta && { delta }),
          ...(normalDelta && { normalDelta }),
        },
        signal,
      )
      part.pose = { world, morph, revision }
      return stream
    }

    function drawShadows(
      atlas: MakerShadowAtlas,
      world: readonly Float64Array[],
      face?: ReadonlyMap<number, FaceDelta>,
      hidden?: ReadonlySet<number>,
    ) {
      signal?.throwIfAborted()
      if (disposed) throw new Error('Inactive Maker renderer')
      if (!caster) throw new Error('No Maker shadow materials')
      const visible = casters.filter(({ part }) => !hidden?.has(part.slot))
      const streams = new Map<Part, GPUBuffer>()
      for (const { part } of visible) {
        if (!streams.has(part)) streams.set(part, deform(part, world, face).buffer)
      }
      caster.draw(atlas, (pass) => {
        let active: GPURenderPipeline | undefined
        for (const { part, pipeline, material, indices, count } of visible) {
          if (pipeline !== active) {
            pass.setPipeline(pipeline)
            active = pipeline
          }
          pass.setVertexBuffer(0, streams.get(part)!)
          pass.setVertexBuffer(1, part.uv)
          if (material) pass.setBindGroup(1, material)
          pass.setIndexBuffer(indices, 'uint32')
          pass.drawIndexed(count)
        }
      })
    }

    function hasAnimatedItems(hidden?: ReadonlySet<number>, eyes?: EyeSelection) {
      for (const slot of animatedItems) {
        if (!hidden?.has(slot) && !eyes?.hidden.has(slot)) return true
      }
      return false
    }

    function draw(
      target: GPUTexture,
      clip: Float32Array,
      world: readonly Float64Array[],
      selection?: HighlightSelection,
      face?: ReadonlyMap<number, FaceDelta>,
      hidden?: ReadonlySet<number>,
      eyes?: {
        selection: EyeSelection
        seconds: number
        position?: Point
        pupils?: ReadonlyMap<number, PupilTransforms>
      },
      foreground?: MakerForeground,
      light?: MakerDirectLight | null,
      scene?: MakerScene,
    ) {
      signal?.throwIfAborted()
      if (disposed) throw new Error('Inactive Maker renderer')
      if (!!lighting !== (light !== undefined))
        throw new Error('Inconsistent Maker directional light')
      const frame = lighting?.frame(light ?? null)
      const cameraPosition = scene?.position ?? eyes?.position
      const attenuation = screenShadows?.bind(target, scene?.screenShadow)
      const eye = eyes?.selection
      if (foreground && eye && foreground.pattern !== eye.pattern.id)
        throw new Error('Stale Maker foreground state')
      if (foreground !== lastForeground) {
        const priority = ({ layer, queue }: Command) =>
          foreground && layer && layer !== 'eyelineShadow' && layer !== 'nose'
            ? foregroundQueue(layer, foreground)
            : queue
        order = commands.toSorted((a, b) => priority(a) - priority(b))
        lastForeground = foreground
      }
      // Camera exclusion applies to all surface and highlight passes. Keep
      // skin streams available for readback and independent shadow views.
      let culled: Set<number> | undefined
      if (bounded.length) {
        const visible = makerFrustum(clip)
        for (const { bounds, slot } of bounded) {
          if (hidden?.has(slot) || eye?.hidden.has(slot)) continue
          const source = scene?.sourceTransforms?.get(slot)
          if (!visible(wardrobeWorldBounds(bounds, world, source && { source }))) {
            culled ??= new Set<number>()
            culled.add(slot)
          }
        }
      }
      const isHidden = (slot: number) =>
        hidden?.has(slot) || eye?.hidden.has(slot) || culled?.has(slot)
      let special: GPUBindGroup | undefined
      if (eyes && eye?.pattern.special) {
        const effect = eye.pattern.special
        special = specials.get(effect.texture.name)
        if (!motion || !special || eye.specialSlot === undefined)
          throw new Error('Unbound Maker eye texture')
        queue.writeBuffer(motion, 48, Float32Array.from(eyeTransform(effect, eyes.seconds)))
      }
      checkVector(clip, 16, 'camera')
      // The HDR target starts at the bottom of the display. Flip before
      // rasterization so adjacent fragments match the original sampling
      // gradients, then restore display order during presentation.
      renderClip.set(clip)
      for (let i = 1; i < 16; i += 4) renderClip[i] = -clip[i]!
      if (frame) {
        cameraData.set(frame.direction, 16)
        cameraData[19] = 1
        cameraData.set(frame.gain, 20)
      }
      if (litSkin) cameraData[50] = Number(!!special)
      if (hasAnimatedItems(hidden, eye)) {
        const seconds = scene?.seconds
        if (seconds === undefined || !Number.isFinite(Math.fround(seconds)))
          throw new RangeError('Missing Maker item animation time')
        cameraData[51] = seconds
      }
      if (screenShadows || hasGlass) {
        if (
          !cameraPosition ||
          cameraPosition.length !== 3 ||
          cameraPosition.some((v) => !Number.isFinite(Math.fround(v)))
        )
          throw new Error('Missing Maker camera position for lit material')
        cameraData.set(cameraPosition, 28)
        if (hasGlass) cameraData.set(light?.color ?? [0, 0, 0], 56)
        for (let i = 0; i < 3; i++) cameraData[36 + i] = 0.4 + 0.6 * (light?.color[i] ?? 0)
      }
      queue.writeBuffer(camera, 0, cameraData)
      // The unlit shell sees the light left by the preceding draw. The
      // forward pass establishes this camera's light for subsequent shells.
      let shellView = view
      if (scene?.initialLight && screenShadows) {
        const color = scene.initialLight
        if (color.length !== 3 || color.some((c) => !Number.isFinite(Math.fround(c)) || c < 0))
          throw new RangeError('Invalid Maker initial light')
        if (!initial) {
          const buffer = cameraBuffer()
          initial = { buffer, view: bindView(buffer) }
        }
        for (let i = 0; i < 3; i++) cameraData[36 + i] = 0.4 + 0.6 * color[i]!
        queue.writeBuffer(initial.buffer, 0, cameraData)
        shellView = initial.view
      }
      const streams = new Map<Part, ReturnType<SkinPart['deform']>>()
      for (const part of parts) streams.set(part, deform(part, world, face))
      if (
        !linear ||
        !result ||
        !depth ||
        depth.width !== target.width ||
        depth.height !== target.height
      ) {
        depth?.destroy()
        linear?.destroy()
        linear = device.createTexture({
          size: [target.width, target.height],
          format: 'rgba16float',
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        })
        result = device.createBindGroup({
          layout: display.getBindGroupLayout(0),
          entries: [{ binding: 1, resource: linear.createView() }],
        })
        depth = device.createTexture({
          size: [target.width, target.height],
          format: makerDepthFormat,
          usage: GPUTextureUsage.RENDER_ATTACHMENT,
        })
      }
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: linear.createView(),
            loadOp: 'clear',
            clearValue: [0, 0, 0, 0],
            storeOp: 'store',
          },
        ],
        depthStencilAttachment: {
          view: depth.createView(),
          depthLoadOp: 'clear',
          depthClearValue: 1,
          depthStoreOp: 'discard',
          stencilLoadOp: 'clear',
          stencilClearValue: 0,
          stencilStoreOp: 'discard',
        },
      })
      pass.setStencilReference(eyeStencil)
      let active: GPURenderPipeline | undefined
      for (const { part, group, indices, count, layer } of order) {
        if (isHidden(part.slot)) continue
        // A dormant eye object has no material until the pattern selects it.
        if (layer === 'special' && (!special || eye?.specialSlot !== part.slot)) continue
        const stream = streams.get(part)!
        pass.setVertexBuffer(0, stream.buffer)
        pass.setVertexBuffer(1, part.uv)
        pass.setIndexBuffer(indices, 'uint32')
        if (typeof group === 'function') {
          group(
            pass,
            renderClip,
            part.joints,
            cameraPosition,
            eye?.pattern.overlay?.name,
            eyes?.pupils?.get(part.slot),
            frame,
          )
          active = undefined
        } else if ('glass' in group) {
          pass.setVertexBuffer(2, stream.basis!)
          pass.setPipeline(group.glass)
          pass.setBindGroup(0, view)
          pass.setBindGroup(1, group.group)
          shellView = view
          active = undefined
        } else if ('emblem' in group) {
          pass.setPipeline(group.emblem)
          pass.setBindGroup(0, view)
          pass.setBindGroup(1, group.group)
          pass.setBindGroup(2, attenuation!)
          shellView = view
          active = undefined
        } else if ('line' in group) {
          pass.setVertexBuffer(2, stream.basis!)
          if ('uv' in group) pass.setVertexBuffer(3, group.uv)
          pass.setPipeline(group.line)
          pass.setBindGroup(0, shellView)
          pass.setBindGroup(1, group.group)
          pass.setBindGroup(2, attenuation!)
          if ('lighting' in group) pass.setBindGroup(3, group.lighting)
          pass.drawIndexed(count)
          pass.setPipeline(group.fill)
          if (shellView !== view) pass.setBindGroup(0, view)
          active = undefined
        } else {
          const pipeline = pipelines.pipeline(layer)
          if (active !== pipeline) {
            pass.setPipeline(pipeline)
            pass.setBindGroup(0, view)
            active = pipeline
          }
          // Every special eye object suppresses the makeup layer, including
          // those drawn together with the ordinary eyes.
          const shadow = special ? undefined : part.shadow
          pass.setVertexBuffer(2, shadow?.uv ?? part.uv)
          pass.setBindGroup(2, shadow?.group ?? noShadow)
          pass.setBindGroup(1, special && eye?.specialSlot === part.slot ? special : group)
        }
        if ('line' in group || passFor(layer) === 'eye') shellView = view
        pass.drawIndexed(count)
      }
      if (selection && overlay && overlayView) {
        pass.setPipeline(overlay)
        pass.setBindGroup(0, overlayView)
        for (const part of parts) {
          if (!part.overlay || isHidden(part.slot)) continue
          const colors = part.overlay.paint(selection)
          if (!colors) continue
          queue.writeBuffer(part.overlay.colors, 0, colors)
          pass.setVertexBuffer(0, streams.get(part)!.buffer)
          pass.setVertexBuffer(1, part.overlay.colors)
          for (const command of commands) {
            if (command.part !== part) continue
            pass.setIndexBuffer(command.indices, 'uint32')
            pass.drawIndexed(command.count)
          }
        }
      }
      pass.end()
      const output = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: target.createView(),
            loadOp: 'clear',
            clearValue: [0, 0, 0, 0],
            storeOp: 'store',
          },
        ],
      })
      output.setPipeline(display)
      output.setBindGroup(0, result)
      output.draw(3)
      output.end()
      queue.submit([encoder.finish()])
      return parts.map((part) => streams.get(part)!.buffer)
    }
    function updateSkin(slot: number, source: MakerSkinSource, surfaceIndex = 0) {
      signal?.throwIfAborted()
      if (disposed) throw new Error('Inactive Maker renderer')
      const update = parts[slot]?.skinBases?.get(surfaceIndex)
      if (!update) throw new Error('Missing Maker skin base')
      update(source)
    }
    function skinBinding(slot: number, surfaceIndex: number) {
      signal?.throwIfAborted()
      if (disposed) throw new Error('Inactive Maker renderer')
      const binding = parts[slot]?.skinLighting?.get(surfaceIndex)
      if (!binding) throw new Error('Missing Maker skin lighting')
      return binding
    }
    function updateSkinLighting(slot: number, values: MakerSkinResponse, surfaceIndex = 0) {
      skinBinding(slot, surfaceIndex).update(values)
    }
    function updateSkinDetail(slot: number, value: MakerSkinDetail | null, surfaceIndex = 0) {
      skinBinding(slot, surfaceIndex).updateDetail(value)
    }
    function updateGarment(slot: number, source: MakerGarmentSource, surfaceIndex = 0) {
      signal?.throwIfAborted()
      if (disposed) throw new Error('Inactive Maker renderer')
      const update = parts[slot]?.garmentBases?.get(surfaceIndex)
      if (!update) throw new Error('Missing Maker garment base')
      update(source)
    }
    /** Both the visible surface and its shadow caster use this uniform.
     * Only the two channel controls change during a clothing transition. */
    function updateCoverage(
      slot: number,
      channels: MakerChannelCoverage['channels'],
      surfaceIndex = 0,
    ) {
      signal?.throwIfAborted()
      if (disposed) throw new Error('Inactive Maker renderer')
      const target = parts[slot]?.coverage?.get(surfaceIndex)
      if (!target) throw new Error('Missing Maker coverage channels')
      const values = Float32Array.from(channels)
      checkVector(values, 2, 'coverage channels')
      queue.writeBuffer(target, (surfaceFloats - 4) * Float32Array.BYTES_PER_ELEMENT, values)
    }
    function updateIris(slot: number, source: MakerIrisSource) {
      signal?.throwIfAborted()
      if (disposed) throw new Error('Inactive Maker renderer')
      const update = parts[slot]?.iris
      if (!update) throw new Error('Missing Maker iris')
      update(source)
    }
    function updateSclera(slot: number, source: MakerScleraSource) {
      signal?.throwIfAborted()
      if (disposed) throw new Error('Inactive Maker renderer')
      const update = parts[slot]?.sclera
      if (!update) throw new Error('Missing Maker sclera')
      update(source)
    }
    function updateEyelineShadow(slot: number, tint: Color) {
      signal?.throwIfAborted()
      if (disposed) throw new Error('Inactive Maker renderer')
      const target = parts[slot]?.eyelineShadow
      if (!target) throw new Error('Missing Maker eyeline shadow')
      const color = Float32Array.from(tint)
      checkVector(color, 4, 'eyeline shadow color')
      queue.writeBuffer(target, 0, color)
    }
    return {
      draw,
      drawShadows,
      updateSkin,
      updateSkinLighting,
      updateSkinDetail,
      updateGarment,
      updateCoverage,
      updateIris,
      updateSclera,
      updateEyelineShadow,
      hasAnimatedItems,
      destroy,
    }
  } catch (error) {
    destroy()
    throw error
  }
}
