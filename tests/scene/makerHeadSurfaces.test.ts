import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { memorySource } from '../../src/io/source'
import { readMakerHeadRig } from '../../src/scene/makerHead'
import { mountMakerHead } from '../../src/scene/makerHeadMount'
import type { HeadMaterial } from '../../src/scene/makerHeadMaterials'
import { bindMakerFaceLines } from '../../src/scene/makerFaceLines'
import { bodyTemplate, faceTemplate } from '../../src/scene/makerSkinTemplate'
import { makerFaceSource } from '../../src/scene/makerFaceBase'
import { bindMakerSclera } from '../../src/scene/makerSclera'
import { bindMakerIrises } from '../../src/scene/makerHeadIrises'
import { bindMakerSpecialEyes } from '../../src/scene/makerSpecialEyes'
import { bindMakerTears } from '../../src/scene/makerTears'
import { bindMakerHeadMouth } from '../../src/scene/makerHeadMouth'
import { bindMakerHeadSkin, type HeadSkinInputs } from '../../src/scene/makerHeadSkin'
import { headProperties } from '../../src/scene/makerHeadSurface'
import { headMasks, headPose, headSurfaceFixture, selection } from '../assets/headFixture'

const features = {
  headId: 200,
  eyebrowId: 1,
  noseId: 4,
  eyelineUpId: 7,
  eyelineDownId: 21,
  eyebrowColor: [0.5, 0.25, 1, 0.75],
  eyelineColor: [0, 0.5, 1, 0.25],
  eyelineUpWeight: 0.125,
  doubleTooth: false,
} as const
const skin = [0.6, 0.5, 0.2, 0.75] as const

// Start from a mounted cross-file skin. Give each test renderer its own
// shader table, including an unbound texture and a non-identity transform.
async function fixture() {
  const { head, materials, textures } = headSurfaceFixture()
  const { block, texture } = await createDecoders(
    await readFile('src/assets/generated/blocks.wasm'),
  )
  const rig = await readMakerHeadRig(
    memorySource(head),
    memorySource(headMasks()),
    selection(200),
    block,
    undefined,
    {
      compressed: true,
      dependencies: [memorySource(materials), memorySource(textures)],
      expand: async (...a) => texture(...a),
    },
  )
  const nodes = headPose().map((n) => ({ ...n, local: Float32Array.from(n.local) }))
  const mounted = mountMakerHead(rig, nodes, 1, 0)
  const source = [...mounted.renderers.values()][0]!
  const base = source.materials![0]!
  const saved = base.images[0]!
  const image = { ...saved.texture, repeat: false, srgb: true, anisotropy: 2 }
  const lineMaps = {
    eyebrow: image,
    nose: null,
    upper: { ...image },
    shadow: { ...image },
    lower: { ...image },
  }
  function slot(program: string, queue: number, tongue = false): HeadMaterial {
    const { shader, material } = base
    const properties: typeof shader.properties = []
    function key(name: string, type: number) {
      const property =
        properties.push({
          ...shader.properties[0]!,
          name,
          type,
          dimension: 2,
          defaultTexture: name === '_NormalMap' ? 'bump' : 'black',
        }) - 1
      return { name, property }
    }
    const item = program === 'main_item'
    const glass = program === 'toon_glasses_lod0'
    const iris = program === 'toon_eye_lod0'
    const special = program === 'toon_textureanimation'
    const images: HeadMaterial['images'][number][] = []
    const textures = (
      glass
        ? ['_MainTex', '_GlassRamp', '_NormalMap']
        : item
          ? ['_MainTex', '_DetailMask', '_ColorMask', '_NormalMap', '_LineMask', '_AnotherRamp']
          : iris
            ? ['_MainTex', '_expression', '_overtex1', '_overtex2']
            : ['_MainTex']
    ).map((name, i) => {
      const empty =
        special ||
        (glass && i === 2) ||
        (iris && i === 1) ||
        (item && ((i === 0 && tongue) || (i === 3 && !tongue) || i > 3))
      const value = material.textures[empty ? 1 : 0]!.value
      images.push(empty ? null : { ...saved, texture: { ...image, srgb: i === 0 || glass } })
      const scaleOffset = special ? ([1, 1, 0, 0] as const) : ([1, 0.5, 0.125, 0] as const)
      return { ...key(name, 4), value: { ...value, scaleOffset } }
    })
    const colors = (
      glass
        ? ['_Color', '_Color4', '_ShadowColor']
        : item
          ? ['_Color', '_Color2', '_Color3', '_ShadowColor', '_Clock']
          : ['_Color', '_shadowcolor']
    ).map((name) => ({
      ...key(name, name === '_Clock' ? 1 : 0),
      value: [0.5, 0, 1, 1] as const,
    }))
    const scalars = glass
      ? ['_ColorInverse', '_ColorSort', '_RimPower']
      : item
        ? [
            '_LineWidthS',
            '_SpeclarHeight',
            '_SpecularPower',
            '_notusetexspecular',
            '_rimpower',
            '_rimV',
            '_ShadowExtend',
            '_ShadowExtendAnother',
            '_AnotherRampFull',
            '_DetailBLineG',
            '_DetailRLineR',
          ]
        : []
    const floats = ['_Cutoff', ...scalars].map((name, i) => ({
      ...key(name, 3),
      value: i ? i / 16 : 0.5,
    }))
    if (special) floats.push({ ...key('_yurayura', 2), value: 0 })
    if (iris)
      floats.push({ ...key('_exppower', 2), value: 0 }, { ...key('_isHighLight', 2), value: 1 })
    return {
      material: { ...material, queue, textures, colors, floats },
      shader: { ...shader, name: 'Shader Forge/' + program, properties },
      images,
    }
  }
  mounted.renderers.clear()
  function add(rendererId: bigint, name: string, casting: number, ...entries: HeadMaterial[]) {
    const active = !name.startsWith('cf_O_gag_eye_')
    const rig = {
      ...source.part.rig,
      rendererId,
      shadows: { casting, receive: active && !name.startsWith('cf_O_namida_') },
    }
    const { mesh } = source.part
    const submeshes = [{ ...mesh.submeshes[0]!, firstIndex: 0, indexCount: mesh.indices.length }]
    mounted.renderers.set(rendererId, {
      ...source,
      materials: entries,
      part: { ...source.part, rig, mesh: { ...mesh, submeshes } },
      node: { ...source.node, name, layer: 10, activeSelf: active, activeInHierarchy: active },
      geometry: { ...source.geometry, name },
    })
  }
  const eye = (queue: number) => slot('toon_eyew_lod0', queue)
  add(1n, 'cf_O_mayuge', 0, eye(2900))
  add(2n, 'cf_O_noseline', 1, slot('toon_nose_lod0', 3000))
  add(3n, 'cf_O_eyeline', 1, eye(2903), eye(2902))
  add(4n, 'cf_O_eyeline_low', 1, eye(2903))
  const tooth = slot('main_item', 2450)
  add(5n, 'cf_O_tooth', 0, tooth)
  add(6n, 'cf_O_canine', 1, tooth)
  add(7n, 'o_tang', 1, slot('main_item', 2450, true))
  const white = eye(2901)
  add(8n, 'cf_Ohitomi_L', 0, white)
  add(9n, 'cf_Ohitomi_R', 1, white)
  add(10n, 'cf_O_gag_eye_02', 0, slot('toon_textureanimation', 2902))
  add(11n, 'cf_O_gag_eye_00', 0, slot('toon_textureanimation', 2902))
  add(12n, 'cf_O_gag_eye_01', 0, slot('toon_textureanimation', 2902))
  add(13n, 'cf_Ohitomi_L02', 0, slot('toon_eye_lod0', 2902))
  add(14n, 'cf_Ohitomi_R02', 0, slot('toon_eye_lod0', 2902))
  return { mounted, lineMaps, tooth, base, add, slot }
}

it('binds only the requested tear mesh with its own glass material and caster', async () => {
  const { mounted, add, slot } = await fixture()
  const source = slot('toon_glasses_lod0', 4010)
  add(15n, 'cf_O_namida_S', 0, source)
  add(16n, 'cf_O_namida_M', 1, source)
  add(17n, 'cf_O_namida_L', 0, source)
  expect(bindMakerTears(mounted, 0, 'forced').size).toBe(0)
  for (const [i, id] of [15n, 16n, 17n].entries()) {
    const meshes = bindMakerTears(mounted, i + 1, 'forced')
    expect([...meshes.keys()]).toEqual([id])
    const mesh = meshes.get(id)!
    expect(mesh.positions).toBe(mounted.renderers.get(id)!.geometry.positions)
    expect(mesh.surfaces).toHaveLength(1)
    const s = mesh.surfaces[0]!
    expect(s.castSolidShadows).toBe(id === 16n)
    expect(s.queue).toBe(4010)
    expect(s.albedo).toBe(source.images[0]!.texture)
    expect(s.scaleOffset).toEqual([1, 0.5, 0.125, 0])
    expect(s.tint[0]).toBeCloseTo(0.21404114, 7)
    expect(s.glass).toEqual({
      quality: 'forced',
      fourth: s.tint,
      shadow: s.tint.slice(0, 3),
      inverse: 1 / 16,
      sort: 2 / 16,
      rimPower: 3 / 16,
      ramp: { image: source.images[1]!.texture, scaleOffset: s.scaleOffset },
    })
  }
  const [main, ramp] = source.images
  for (const images of [
    [null, ramp!, null],
    [main!, null, null],
    [main!, { ...ramp!, texture: { ...ramp!.texture, srgb: false } }, null],
  ]) {
    add(15n, 'cf_O_namida_S', 0, { ...source, images })
    expect(() => bindMakerTears(mounted, 1, 'forced')).toThrow(/head map|tear material/)
  }
  add(15n, 'cf_O_namida_S', 0, slot('toon_nose_lod0', 4010))
  expect(() => bindMakerTears(mounted, 1, 'forced')).toThrow('head material')
})

async function skinFixture() {
  const { base, mounted, add, lineMaps } = await fixture()
  const { shader, material } = base
  const properties: typeof shader.properties = []
  function key(name: string, type: number, defaultTexture = '') {
    const property =
      properties.push({
        ...shader.properties[0]!,
        name,
        type,
        dimension: 2,
        defaultTexture,
      }) - 1
    return { name, property }
  }
  const maps = [
    '_MainTex',
    '_DetailMask',
    '_NormalMask',
    '_NormalMap',
    '_NormalMapDetail',
    '_LineMask',
    '_AlphaMask',
    '_Texture2',
    '_Texture3',
    '_liquidmask',
    '_overtex1',
    '_overtex2',
    '_overtex3',
  ]
  const images: HeadMaterial['images'][number][] = []
  const textures = maps.map((name, i) => {
    const empty = [0, 3, 4, 5, 6, 10, 12].includes(i)
    const fallback = i === 0 || i === 6 ? 'white' : i === 3 || i === 4 ? 'bump' : 'black'
    const value = material.textures[empty ? 1 : 0]!.value
    images.push(
      empty
        ? null
        : {
            ...base.images[0]!,
            texture: { ...lineMaps.eyebrow, srgb: i === 7 || i === 11 },
          },
    )
    return {
      ...key(name, 4, fallback),
      value: { ...value, scaleOffset: [1, 1, 0, i / 16] as const },
    }
  })
  const floats = [
    '_Cutoff',
    '_nipsize',
    '_nip',
    '_tex1mask',
    '_nip_specular',
    '_linetexon',
    '_ShadowExtend',
    '_SpeclarHeight',
    '_notusetexspecular',
    '_rimpower',
    '_rimV',
    '_liquidftop',
    '_liquidfbot',
    '_liquidbtop',
    '_liquidbbot',
    '_alpha_a',
    '_alpha_b',
  ].map((name, i) => ({ ...key(name, 2), value: i ? i / 16 : 0.5 }))
  const colors = ['_overcolor2', '_SpecularColor', '_LiquidTiling'].map((name, i) => ({
    ...key(name, i === 2 ? 1 : 0),
    value: features.eyebrowColor,
  }))
  add(15n, 'cf_O_face', 1, {
    shader: { ...shader, name: 'Shader Forge/main_skin', properties },
    material: { ...material, queue: 2360, colors, textures, floats },
    images,
  })
  const r = mounted.renderers.get(15n)!
  const mesh = r.part.mesh
  const uv = Array.from({ length: 4 }, (_, i) => new Float32Array(mesh.vertexCount * 2).fill(i / 8))
  mounted.renderers.set(15n, { ...r, part: { ...r.part, mesh: { ...mesh, uv } } })
  const st = [1, 1, 0, 0] as const
  const layer = { scaleOffset: st, adjustment: st }
  const linear = { ...lineMaps.shadow, srgb: false }
  const inputs: HeadSkinInputs = {
    template: {
      paintMask: { image: linear, scaleOffset: st },
      main: st,
      mask: st,
      paints: [st, st],
      cheek: layer,
      lipLine: layer,
      mole: st,
    },
    base: { id: 200, main: lineMaps.eyebrow, mask: linear },
    colors: { skinMainColor: skin, skinSubColor: skin },
    state: { blushEnabled: true, blushRate: 0.75, faceLiquid: 2, tears: 0 },
    lighting: { detailScale: 0.75, specularPower: 0.5 },
    detail: { normal: linear, line: linear },
    selection: {
      makeup: {
        headId: 200,
        cheekId: 0,
        cheekColor: skin,
        lipLineId: 1,
        lipLineColor: skin,
        moleId: 0,
        moleColor: skin,
        moleLayout: st,
        paintId: [0, 0],
        paintColor: [skin, skin],
        paintLayout: [st, st],
        lipId: 2,
        lipColor: skin,
        lipGlossPower: 0.25,
        eyeshadowId: 3,
        eyeshadowColor: skin,
      },
      textures: {
        cheek: null,
        lipLine: lineMaps.shadow,
        mole: null,
        paints: [null, null],
        lip: lineMaps.upper,
        eyeshadow: lineMaps.lower,
      },
    },
  }
  const bind = (changes: Partial<HeadSkinInputs> = {}) =>
    bindMakerHeadSkin(mounted, { ...inputs, ...changes }).get(15n)!.surfaces[0]!
  return { bind, inputs, uv }
}

it('keeps face paint, lipstick and the three lighting coordinates on their own slots', async () => {
  const { bind, inputs, uv } = await skinFixture()
  const s = bind()
  expect(s.queue).toBe(2360)
  expect(s.skinCoverage).toEqual({ castShadows: true, channels: [15 / 16, 1] })
  const h = s.skin!
  expect(h.receiveShadows).toBe(true)
  expect(h.uv2).toBe(uv[1])
  expect(h.uv3).toBe(uv[2])
  expect(h.uv4).toBe(uv[3])
  expect(h.base?.kind === 'face' && h.base.lip?.image).toBe(inputs.selection.textures.lipLine)
  expect(h.overlays[0]?.image).toBe(inputs.selection.textures.lip)
  expect(h.overlays[1]?.color[0]).toBeCloseTo(0.214041, 6)
  expect(h.overlays[1]?.color[3]).toBe(Math.fround(0.15))
  expect(h.overlays[2]?.image).toBe(inputs.selection.textures.eyeshadow)
  expect(h.overlays.map((m) => m?.scaleOffset[3])).toEqual([10 / 16, 11 / 16, 12 / 16])
  expect(h).toMatchObject({
    detailScale: 0.75,
    specularPower: 0.5,
    nailPower: 0.25,
    eyeMakeup: true,
  })
  expect(h.detailNormal?.scaleOffset[3]).toBe(4 / 16)
  expect(h.line?.scaleOffset[3]).toBe(5 / 16)
  expect(h.liquid?.amounts).toEqual([11 / 16, 12 / 16, 13 / 16, 14 / 16, 2])
  const cleared = bind({ state: { ...inputs.state, blushEnabled: false }, detail: null }).skin!
  expect(cleared.overlays[1]?.color[3]).toBe(0)
  expect(cleared.detailNormal).toBeUndefined()
  expect(cleared.line).toBeUndefined()
})

it('rejects mismatched face images, detail color spaces and incomplete geometry', async () => {
  const { bind, inputs, uv } = await skinFixture()
  const selection = inputs.selection
  expect(() => bind({ base: { ...inputs.base, id: 0 } })).toThrow('skin head')
  expect(() =>
    bind({ selection: { ...selection, textures: { ...selection.textures, lip: null } } }),
  ).toThrow('face overlay')
  expect(() => bind({ detail: { normal: inputs.base.main, line: inputs.detail!.line } })).toThrow(
    'detail maps',
  )
  uv.pop()
  expect(() => bind()).toThrow('face geometry')
})

it('uses the compositor mask, transforms and placement with the selected head and active paints', async () => {
  const { base, lineMaps } = await fixture()
  const { material, shader } = base
  const properties: typeof shader.properties = []
  function key(name: string, type: number) {
    const property = properties.push({ ...shader.properties[0]!, name, type, dimension: 2 }) - 1
    return { name, property }
  }
  const names = [
    '_MainTex',
    '_ColorMask',
    '_Texture3',
    '_Texture4',
    '_Texture5',
    '_Texture6',
    '_Texture7',
    '_paintmask',
  ]
  const textures = names.map((name, i) => ({
    ...key(name, 4),
    value: {
      ...material.textures[name === '_paintmask' ? 0 : 1]!.value,
      scaleOffset: [1, 1, 0, i / 16] as const,
    },
  }))
  const colors = ['_tex4uv', '_tex5uv'].map((name, i) => ({
    ...key(name, 1),
    value: [0.5, i, 0.125, -4] as const,
  }))
  const entry = {
    shader: { ...shader, name: 'Shader Forge/create_head', properties },
    material: { ...material, queue: 2000, textures, colors },
    images: names.map((n) => (n === '_paintmask' ? base.images[0]! : null)),
  }
  const template = faceTemplate(entry)
  expect(() => bodyTemplate(entry)).toThrow('material')
  const body = bodyTemplate({
    ...entry,
    shader: { ...entry.shader, name: 'Shader Forge/create_body' },
  })
  expect(body.paintMask).toEqual(template.paintMask)
  expect(body.paints).toEqual([
    [1, 1, 0, 2 / 16],
    [1, 1, 0, 5 / 16],
  ])
  expect(body.tan).toEqual([1, 1, 0, 3 / 16])
  expect(template.paintMask.image).toBe(base.images[0]!.texture)
  expect(template.paintMask.scaleOffset).toEqual([1, 1, 0, 7 / 16])
  const head = { id: 200, main: lineMaps.eyebrow, mask: lineMaps.shadow }
  const selection = {
    makeup: {
      headId: 200,
      cheekId: 1,
      cheekColor: skin,
      lipLineId: 2,
      lipLineColor: skin,
      moleId: 1,
      moleColor: skin,
      moleLayout: [0.75, 0.5, -1, 0.25],
      paintId: [1, 201],
      paintColor: [features.eyebrowColor, skin],
      paintLayout: [
        [-0.5, 1.5, 1.5, 0.825],
        [0.5, 0, 0, -0.5],
      ],
    },
    textures: {
      cheek: lineMaps.upper,
      lipLine: lineMaps.lower,
      mole: lineMaps.shadow,
      paints: [lineMaps.upper, lineMaps.lower],
    },
  } as const
  const skinColors = { skinMainColor: skin, skinSubColor: features.eyelineColor }
  const source = makerFaceSource(template, head, selection, skinColors)
  expect(source.primary).toBe(skin)
  expect(source.secondary).toBe(skinColors.skinSubColor)
  expect(source.main.image).toBe(head.main)
  expect(source.mask?.image).toBe(head.mask)
  expect(source.lip?.image).toBe(selection.textures.lipLine)
  expect(source.cheek?.adjustment).toBe(colors[0]!.value)
  expect(source.lip?.adjustment).toBe(colors[1]!.value)
  expect(source.paints[0]?.scaleOffset).toEqual([1, 1, 0, 2 / 16])
  expect(source.paints[1]?.scaleOffset).toEqual([1, 1, 0, 6 / 16])
  expect(source.paints[0]?.placement).toEqual([0.25, Math.fround(-0.3), -1, -0.8225001096725464])
  expect(source.paints[1]?.placement).toEqual([0, Math.fround(0.3), 1, -8])
  expect(source.paints[0]?.color[0]).toBeCloseTo(0.214041, 6)
  expect(source.mole).toMatchObject({ offset: [-0.125, 0], size: Math.fround(0.175) })
  const empty = { ...selection, textures: { ...selection.textures, cheek: null } }
  expect(() => makerFaceSource(template, head, empty, skinColors)).toThrow('face image')
  expect(
    makerFaceSource(
      template,
      head,
      { ...empty, makeup: { ...empty.makeup, cheekId: 0 } },
      skinColors,
    ).cheek,
  ).toBeUndefined()
  expect(() => makerFaceSource(template, { ...head, id: 0 }, selection, skinColors)).toThrow(
    'face base',
  )
  expect(() => faceTemplate({ ...entry, images: entry.images.map(() => null) })).toThrow('map')
  const unexpected = {
    ...entry,
    images: [base.images[0]!, ...entry.images.slice(1)],
    material: {
      ...entry.material,
      textures: [{ ...textures[0]!, value: material.textures[0]!.value }, ...textures.slice(1)],
    },
  }
  expect(() => faceTemplate(unexpected)).toThrow('Unexpected Maker face template texture')
})

it('keeps independent iris paints and shares only the selected highlights', async () => {
  const { mounted, lineMaps } = await fixture()
  const pupil = {
    id: 2,
    baseColor: features.eyebrowColor,
    subColor: features.eyelineColor,
    gradMaskId: 1,
    gradBlend: 0.75,
    gradScale: 0.25,
    gradOffsetY: 0.75,
  }
  const image = { ...lineMaps.eyebrow, mipCount: 1, anisotropy: 1 }
  const source = {
    features: {
      headId: 200,
      pupil: [pupil, { ...pupil, id: 4, gradScale: 2, gradOffsetY: -1, gradBlend: 1.5 }],
      hlUpColor: features.eyebrowColor,
      hlDownColor: features.eyelineColor,
    },
    iris: {
      left: { main: lineMaps.upper, gradient: image },
      right: { main: lineMaps.lower, gradient: image },
      upper: image,
      lower: { ...image },
    },
  } as const
  const st = [1, 1, 0, 0] as const
  const eyes = [
    { base: st, upper: st, lower: st },
    { base: [2, 1, 0, 0], upper: st, lower: st },
  ] as const
  const pair = bindMakerIrises(mounted, source, 1, eyes, 'enabled')
  expect([...pair.keys()]).toEqual([13n, 14n])
  const left = pair.get(13n)!,
    right = pair.get(14n)!
  expect(left.bones).toBe(mounted.renderers.get(13n)!.geometry.bones)
  expect(right.iris!.tangents).toBe(right.basis!.tangents)
  expect(left.iris!.base!.source).toMatchObject({ offset: 0.25, scale: -0.5, blend: 0.75 })
  expect(right.iris!.base!.source).toMatchObject({ offset: -0.5, scale: 1, blend: 1.5 })
  expect(left.iris!.base!.source.main).toBe(lineMaps.upper)
  expect(right.iris!.base!.source.main).toBe(lineMaps.lower)
  expect(left.iris!.upper.map).toBe(right.iris!.upper.map)
  expect(left.iris!.lower.map).toBe(source.iris.lower)
  expect(right.iris!.upper.color[0]).toBeCloseTo(0.214041, 6)
  expect(left.iris!.rotation).toBe(Math.fround(-0.02))
  expect(right.iris!.rotation).toBe(Math.fround(0.02))
  expect(right.surfaces[0]).toMatchObject({ layer: 'iris', queue: 2902, scaleOffset: eyes[1].base })
  expect(() => bindMakerIrises({ ...mounted, id: 0 }, source, 0, eyes, 'enabled')).toThrow(
    'selection',
  )
  const lower = { ...image, repeat: true }
  expect(() =>
    bindMakerIrises(mounted, { ...source, iris: { ...source.iris, lower } }, 0, eyes, 'enabled'),
  ).toThrow('highlight')
})

it('keeps special eyes in pattern order with the original inactive objects and skin palettes', async () => {
  const { mounted } = await fixture()
  const eyes = bindMakerSpecialEyes(mounted)
  expect([...eyes.keys()]).toEqual([11n, 12n, 10n])
  for (const [id, mesh] of eyes) {
    const entry = mounted.renderers.get(id)!
    expect(mesh.positions).toBe(entry.geometry.positions)
    expect(mesh.bones).toBe(entry.geometry.bones)
    expect(mesh.surfaces).toMatchObject([
      { layer: 'special', queue: 2902, scaleOffset: [1, 1, 0, 0] },
    ])
    expect(mesh.surfaces[0]!.albedo).toBeUndefined()
  }
  const entry = mounted.renderers.get(11n)!
  mounted.renderers.set(11n, { ...entry, node: { ...entry.node, activeSelf: true } })
  expect(() => bindMakerSpecialEyes(mounted)).toThrow('head part')
  const { part } = entry
  const rig = { ...part.rig, shadows: { casting: 1, receive: false } }
  mounted.renderers.set(11n, { ...entry, part: { ...part, rig } })
  expect(() => bindMakerSpecialEyes(mounted)).toThrow('special eye material')
})

it('binds one two-color sclera source to two independently projected eye meshes', async () => {
  const { mounted, lineMaps } = await fixture()
  const source = {
    features: {
      headId: 200,
      whiteBaseColor: features.eyebrowColor,
      whiteSubColor: features.eyelineColor,
    },
    textures: { sclera: lineMaps.eyebrow },
  }
  const eyes = bindMakerSclera(mounted, source, 'forced')
  expect([...eyes.keys()]).toEqual([8n, 9n])
  const left = eyes.get(8n)!.surfaces[0]!,
    right = eyes.get(9n)!.surfaces[0]!
  expect(left).toMatchObject({
    queue: 2901,
    layer: 'sclera',
    castEyeShadows: false,
    scaleOffset: [1, 0.5, 0.125, 0],
  })
  expect(right.castEyeShadows).toBe(true)
  expect(left.albedo).toBeUndefined()
  expect(left.sclera).toBe(right.sclera)
  const { base } = left.sclera!
  expect(base.main).toBe(source.textures.sclera)
  expect(base.primary[0]).toBeCloseTo(0.214041, 6)
  expect(base.secondary[1]).toBeCloseTo(0.214041, 6)
  expect([base.primary[3], base.secondary[3]]).toEqual([0.75, 0.25])
  expect(() => bindMakerSclera({ ...mounted, id: 0 }, source, 'forced')).toThrow('selection')
  const other = mounted.renderers.get(9n)!
  mounted.renderers.set(9n, { ...other, materials: [{ ...other.materials![0]! }] })
  expect(() => bindMakerSclera(mounted, source, 'forced')).toThrow('pair')
})

it('shares upper geometry but preserves independent maps, queues, tints and casting state', async () => {
  const { mounted, lineMaps } = await fixture()
  const lines = bindMakerFaceLines(mounted, { features, textures: lineMaps }, skin, 'forced')
  expect([...lines.keys()]).toEqual([1n, 2n, 3n, 4n])
  const [upper, shadow] = lines.get(3n)!.surfaces
  expect(upper!.indices).toBe(shadow!.indices)
  expect(upper!.albedo).toBe(lineMaps.upper)
  expect(shadow!.albedo).toBe(lineMaps.shadow)
  expect(upper).toMatchObject({
    queue: 2903,
    layer: 'eyeline',
    castEyeShadows: true,
    maxAnisotropy: 8,
    scaleOffset: [1, 0.5, 0.125, 0],
  })
  expect(upper!.tint[1]).toBeCloseTo(0.214041, 6)
  expect(upper!.tint[3]).toBe(0.25)
  expect(shadow).toMatchObject({
    queue: 2902,
    layer: 'eyelineShadow',
    tint: skin,
    castEyeShadows: true,
  })
  expect(lines.get(1n)!.surfaces[0]).toMatchObject({ layer: 'brow', castEyeShadows: false })
  const nose = lines.get(2n)!.surfaces[0]!
  expect(nose.albedo).toBeUndefined()
  expect(nose.castEyeShadows).toBeUndefined()
  expect(nose.castSolidShadows).toBe(true)
  const changed = bindMakerFaceLines(
    mounted,
    { features: { ...features, noseId: 0 }, textures: { ...lineMaps, nose: lineMaps.eyebrow } },
    skin,
    'disabled',
  )
  expect(changed.get(2n)!.surfaces[0]).toMatchObject({ maxAnisotropy: 1, layer: 'nose' })
})

it('keeps the tongue normal, the raw clock vector and renderer-specific tooth switches', async () => {
  const { mounted } = await fixture()
  expect([...bindMakerHeadMouth(mounted, features).keys()]).toEqual([5n, 7n])
  const mouth = bindMakerHeadMouth(mounted, { ...features, doubleTooth: true })
  const tooth = mouth.get(5n)!.surfaces[0]!,
    canine = mouth.get(6n)!.surfaces[0]!,
    tongue = mouth.get(7n)!.surfaces[0]!
  expect(tooth.albedo).toBe(canine.albedo)
  expect(tooth.tint[0]).toBeCloseTo(0.214041, 6)
  expect(tooth.item).toMatchObject({
    castShadows: false,
    receiveShadows: true,
    clock: [0.5, 0, 1, 1],
    specularHeight: 2 / 16,
    detailRamp: 11 / 16,
  })
  expect(canine.item?.castShadows).toBe(true)
  expect(tongue.albedo).toBeUndefined()
  expect(tongue.item?.normal?.image.srgb).toBe(false)
  expect(tongue.item?.line).toBeUndefined()
})

it('rejects a stale head, missing line maps, duplicate properties and partial mip chains', async () => {
  const { mounted, lineMaps, tooth } = await fixture()
  expect(() => bindMakerHeadMouth(mounted, { ...features, headId: 0 })).toThrow('selection')
  expect(() =>
    bindMakerFaceLines(
      mounted,
      { features: { ...features, noseId: 2 }, textures: lineMaps },
      skin,
      'forced',
    ),
  ).toThrow('selection')
  const { floats } = tooth.material
  const duplicate = { ...tooth, material: { ...tooth.material, floats: [...floats, floats[0]!] } }
  expect(() => headProperties(duplicate, 'main_item').scalar('_Cutoff')).toThrow('property')
  const images = [...tooth.images]
  images[0] = { ...images[0]!, nextLevel: 1 }
  expect(() => headProperties({ ...tooth, images }, 'main_item').map('_MainTex')).toThrow('map')
  expect(() => headProperties(tooth, 'main_item').color('_Clock')).toThrow('property')
  mounted.renderers.delete(3n)
  expect(() =>
    bindMakerFaceLines(mounted, { features, textures: lineMaps }, skin, 'forced'),
  ).toThrow('head part')
})
