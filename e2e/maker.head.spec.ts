import { expect, test } from '@playwright/test'
import {
  headFixture,
  headMasks,
  headPose,
  headSurfaceFixture,
  selection,
} from '../tests/assets/headFixture'
import { faceCard, faceRecord } from '../tests/fixtures/facePreset'
import { characterLists } from '../tests/assets/patternFixture'
import { textureArchive } from '../tests/assets/textureFixture'
import { skeletonFixture } from '../tests/assets/skeletonFixture'
import { faceLayerLists } from '../tests/fixtures/appearance'
import { wardrobeCard, wardrobeCoordinate } from '../tests/fixtures/wardrobe'
import { openRuntime } from './browser'

test('keeps the active prefab, expression targets and curve buffers together through the worker', async ({
  page,
}) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async ({ masks, head, choices, pose, body }) => {
      const path = '/web/legacy/maker.js'
      const {
        loadMakerHeadRig,
        mountMakerHead,
        loadMakerSkeleton,
      }: typeof import('../src/web/legacy/maker') = await import(path)
      const source = new File([Uint8Array.from(head)], 'bo_head_50.unity3d')
      const axes = new File([Uint8Array.from(masks)], 'customshape.unity3d')
      const { signal } = new AbortController()
      const skeleton = await loadMakerSkeleton(
        new File([Uint8Array.from(body)], 'oo_base.unity3d'),
        signal,
      )
      const attached = []
      let character = skeleton.nodes
      const rows = []
      const mounts = []
      let nodes: import('../src/scene/makerPose').MakerNode[] = pose.map((n) => ({
        ...n,
        local: Float32Array.from(n.local),
      }))
      for (const choice of choices) {
        const rig = await loadMakerHeadRig(axes, source, choice, signal)
        const next = mountMakerHead(rig, character, skeleton.anchor, skeleton.rootBone)
        character = next.nodes
        attached.push([
          next.root === skeleton.nodes.length,
          next.joints.get('joint0') === skeleton.head.nodes.get('joint0'),
          character[next.joints.get('joint0')!]!.local[2],
          skeleton.indices.get(500n) === skeleton.anchor,
          skeleton.body.nodes.has('cf_J_N_FaceRoot'),
        ])
        const mounted = mountMakerHead(rig, nodes, 1, 0)
        nodes = mounted.nodes
        const part = mounted.renderers.get(rig.face.targets[1]!.rendererId)!
        mounts.push([
          mounted.root,
          nodes.length,
          nodes[mounted.joints.get('joint0')!]!.local[2],
          part.geometry.bones,
          part.expression === rig.face.targets[1],
        ])
        const binding = rig.curves.bindings[0]!
        rows.push([
          rig.id,
          Number(rig.root.pathId),
          Number(rig.animation.pathId),
          rig.hierarchy.nodes.get(rig.joints.get(binding.name)!)!.name,
          rig.curves.tracks.get(binding.name) === binding.keys,
          binding.keys[0],
          Number(rig.face.targets[0]!.objectId),
          rig.face.targets[0]!.positions.length > 0,
          rig.parts.length,
          rig.parts[0]!.mesh.blendShapes === rig.face.targets[0]!.shapes,
          rig.parts[2]!.mesh.positions === rig.face.targets[0]!.positions,
          rig.parts[1]!.mesh.inverseBind.length,
          rig.parts[1]!.rig.materials[0],
        ])
      }
      const failures = []
      for (const action of [
        () => loadMakerHeadRig(source, axes, choices[0]!, signal),
        () => loadMakerHeadRig(axes, source, { ...choices[0]!, shape: choices[1]!.shape }, signal),
        () => loadMakerHeadRig(axes, source, choices[0]!, AbortSignal.abort()),
      ]) {
        try {
          await action()
        } catch (e) {
          failures.push(String(e))
        }
      }
      return { rows, failures, mounts, attached }
    },
    {
      masks: [...headMasks()],
      head: [...headFixture()],
      choices: [selection(200), selection(201)],
      pose: headPose(),
      body: [...skeletonFixture()],
    },
  )
  const link = expect.objectContaining({ fileId: 1, pathId: -9007199254740995n })
  expect(result.attached).toEqual([
    [true, true, 0.25, true, false],
    [true, true, 0.75, true, false],
  ])
  expect(result.mounts).toEqual([
    [64, 68, 0.25, [60, 61], true],
    [64, 68, 0.75, [60, 61], true],
  ])
  expect(result.rows).toEqual([
    [200, 200000, 1, 'joint0', true, 2, 200001, true, 3, true, true, 32, link],
    [201, 201000, 2, 'joint0', true, 3, 201001, true, 3, true, true, 32, link],
  ])
  expect(result.failures).toEqual([
    expect.stringContaining('matching head archive'),
    expect.stringContaining('head selection'),
    expect.stringContaining('AbortError'),
  ])
})
test('transfers shared materials and both same-named images from their own files', async ({
  page,
}) => {
  await openRuntime(page)
  const { head, materials, textures } = headSurfaceFixture()
  const result = await page.evaluate(
    async ({ head, masks, materials, textures, choice }) => {
      const path = '/web/legacy/maker.js'
      const { loadMakerHeadRig }: typeof import('../src/web/legacy/maker') = await import(path)
      const file = (bytes: number[], name: string) => new File([Uint8Array.from(bytes)], name)
      const archive = file(head, 'bo_head_50.unity3d')
      const axes = file(masks, 'customshape.unity3d')
      const dependencies = [file(materials, 'shared.unity3d'), file(textures, 'images.unity3d')]
      const { signal } = new AbortController()
      const rows = []
      for (const compressed of [true, false]) {
        const rig = await loadMakerHeadRig(axes, archive, choice, signal, {
          dependencies,
          compressed,
        })
        const slots = rig.parts.map((p) => rig.materials!.get(p.rig.rendererId)![0]!)
        const first = slots[0]!
        rows.push([
          slots.every((s) => s === first),
          first.shader.name,
          first.images.map((image) => (image ? [...image.texture.pixels.slice(0, 4)] : null)),
        ])
      }
      return rows
    },
    {
      head: [...head],
      materials: [...materials],
      textures: [...textures],
      masks: [...headMasks()],
      choice: selection(201),
    },
  )
  expect(result).toEqual([
    [true, 'Example/Fabric', [[224, 7, 0, 0], null, [0, 248, 0, 0]]],
    [true, 'Example/Fabric', [[0, 255, 0, 255], null, [255, 0, 0, 255]]],
  ])
})

test('stages a verified head without dropping edits and rejects stale or cancelled commits', async ({
  page,
}) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async ({ data, head, masks, choice }) => {
      const path = '/web/legacy/maker.js'
      const {
        prepareMakerHeadChange,
        prepareMakerHeadView,
      }: typeof import('../src/web/legacy/maker') = await import(path)
      const { Workspace, openFiles, changes, run } = window.runtime
      const w = new Workspace()
      const { signal } = new AbortController()
      const file = (bytes: number[], name: string) => new File([Uint8Array.from(bytes)], name)
      const archive = file(head, 'bo_head_50.unity3d')
      const axes = file(masks, 'customshape.unity3d')
      await openFiles(w, [file(data, 'First.png'), file(data, 'Second.png')], signal)
      const prepare = (s = signal) => prepareMakerHeadChange(w, axes, archive, choice, s)
      const first = w.selected!
      const errors = []
      const stale = await prepare()
      w.select(w.items[1]!.id)
      try {
        stale.commit()
      } catch (e) {
        errors.push(String(e))
      }
      w.select(first.id)
      const controller = new AbortController()
      const cancelled = await prepare(controller.signal)
      controller.abort()
      try {
        cancelled.commit()
      } catch (e) {
        errors.push(String(e))
      }
      w.commitFields([
        { field: 'b0', value: 0.625 },
        { field: 'f0', value: 0.875 },
        { field: 'face.foregroundEyes', value: 2 },
      ])
      const prior = w.selected!
      const view = prepareMakerHeadView(w, signal)
      const read = (item: typeof prior) =>
        ['b0', 'f0', 'face.foregroundEyes'].map((key) =>
          window.runtime.currentValue(item, window.runtime.fieldIndex(item.asset).get(key)!),
        )
      view.commit()
      const stage = await prepare()
      const before = w.selected === prior
      const staged = read(stage.selection.selected)
      stage.commit()
      const changed = w.selected!
      const revision = w.revision
      const again = await prepare()
      again.commit()
      const stable = revision === w.revision
      let invalidated = false
      try {
        view.check()
      } catch {
        invalidated = true
      }
      const { copy } = await run(
        { kind: 'copy', source: changed.asset.source, edits: changes(changed) },
        signal,
      )
      const { asset } = await run(
        { kind: 'open', source: window.runtime.snapshot(copy), name: 'Edited.png' },
        signal,
      )
      w.undo()
      const restored = w.selected === prior
      w.redo()
      return {
        errors,
        before,
        staged,
        invalidated,
        reused: view.selection.selected === prior && again.selection.selected === changed,
        published: stage.selection.selected === changed,
        restored,
        stable,
        redone: w.selected === changed,
        previous: stage.previous,
        head: stage.rig.id,
        sex: asset.makerSex,
        writes: changed.writes,
        bytes: [...new Uint8Array(await copy.arrayBuffer())],
      }
    },
    {
      data: [...faceCard(0, false)],
      head: [...headFixture()],
      masks: [...headMasks()],
      choice: selection(200),
    },
  )
  expect(result.errors).toEqual([
    expect.stringContaining('changed'),
    expect.stringContaining('AbortError'),
  ])
  expect(result).toMatchObject({
    before: true,
    staged: [0.625, 0.875, 2],
    invalidated: true,
    reused: true,
    published: true,
    restored: true,
    redone: true,
    stable: true,
    previous: 0,
    head: 200,
    sex: 0,
  })
  expect(result.writes).toEqual([
    { field: 'b0', value: 0.625 },
    { field: 'f0', value: 0.875 },
    { field: 'face.foregroundEyes', value: 2 },
  ])
  const expected = faceCard(
    200,
    false,
    'KK',
    undefined,
    {
      shapeValueFace: faceRecord(200, false).shapeValueFace.with(0, 0.875),
      foregroundEyes: 2,
    },
    { shapeValueBody: Array(44).fill(0.5).with(0, 0.625) },
  )
  expect(Uint8Array.from(result.bytes)).toEqual(expected)
})

test('resolves enabled outfit makeup from the staged card and loads shared paints once', async ({
  page,
}) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async ({ card, base, extra, tint, paint }) => {
      const path = '/web/legacy/maker.js'
      const {
        loadMakerFaceLayerLists,
        loadMakerFaceMakeup,
        loadMakerHeadState,
      }: typeof import('../src/web/legacy/maker') = await import(path)
      const { Workspace, openFiles } = window.runtime
      const w = new Workspace()
      const { signal } = new AbortController()
      const file = (data: number[], name: string) => new File([Uint8Array.from(data)], name)
      await openFiles(w, [file(card, 'Face.png')], signal)
      const asset = w.selected!.asset
      const lists = await loadMakerFaceLayerLists(
        file(base, '00.unity3d'),
        file(extra, '50.unity3d'),
        signal,
      )
      const archives = new Map(
        [
          file(tint, 'mt_eyeshadow_00.unity3d'),
          file(tint, 'mt_lip_00.unity3d'),
          file(tint, 'mt_lipline_00.unity3d'),
          file(paint, 'mt_face_paint_50.unity3d'),
        ].map((f) => ['chara/' + f.name, f]),
      )
      const load = (s = signal) => loadMakerFaceMakeup(asset, lists, archives, false, s)
      const { makeup, textures } = await load()
      const state = await loadMakerHeadState(
        asset,
        new File(['<System><Etc><hohoAka>True</hohoAka></Etc></System>'], 'system.xml'),
        signal,
      )
      archives.delete('chara/mt_face_paint_50.unity3d')
      const errors = []
      for (const action of [() => load(), () => load(AbortSignal.abort())]) {
        try {
          await action()
        } catch (e) {
          errors.push(String(e))
        }
      }
      return {
        makeup,
        state,
        errors,
        shared: textures.paints[0] === textures.paints[1],
        paintAlpha: textures.paints[0]?.pixels[3],
        maps: [
          textures.eyeshadow,
          textures.lip,
          textures.lipLine,
          textures.mole,
          textures.cheek,
          ...textures.paints,
        ].map((t) => t?.format ?? null),
      }
    },
    {
      card: [
        ...wardrobeCard({
          status: {
            coordinateType: 6,
            hohoAkaRate: 0.75,
            siruLv: Uint8Array.of(2, 0, 3, 0, 1),
            tearsLv: 1,
          },
          face: { ...faceRecord(201, false), moleId: 0 },
          outfit: wardrobeCoordinate(6, {
            makeup: { eyeshadowId: 4, cheekId: 0, lipId: 4, paintId: [201, 201] },
          }),
        }),
      ],
      base: [...characterLists([...faceLayerLists()])],
      extra: [...characterLists([...faceLayerLists(true)])],
      tint: [...textureArchive(undefined, undefined, 'Main_4')],
      paint: [
        ...textureArchive(
          undefined,
          {
            type: 12,
            count: 1,
            srgb: true,
            pixels: Buffer.of(0, 255, 2, 0, 0, 0, 0, 0, 255, 255, 0, 0, 0, 0, 0, 0),
          },
          'Main_201',
        ),
      ],
    },
  )
  expect(result.makeup).toMatchObject({
    coordinate: 6,
    override: true,
    headId: 201,
    lipLineId: 4,
    lipGlossPower: 0.625,
    paintId: [201, 201],
    paintLayout: [
      [0.125, 0.25, 0.375, 0.5],
      [0.5, 0.375, 0.25, 0.125],
    ],
  })
  expect(result.state).toEqual({ blushEnabled: true, blushRate: 0.75, faceLiquid: 2, tears: 1 })
  expect(result.shared).toBe(true)
  // The face paint uses the reference BC3 palette, including opacity.
  expect(result.paintAlpha).toBe(48)
  expect(result.maps).toEqual(['rgba8', 'rgba8', 'rgba8', null, null, 'rgba8', 'rgba8'])
  expect(result.errors).toEqual([
    expect.stringContaining('mt_face_paint_50'),
    expect.stringContaining('AbortError'),
  ])
})

test('loads selected face layers with a separate shadow, empty nose and calibrated sclera mask', async ({
  page,
}) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async ({ data, base, extra, brow, upper, lower, right, gradient }) => {
      const path = '/web/legacy/maker.js'
      const {
        loadMakerFaceLayerLists,
        loadMakerFaceLayers,
      }: typeof import('../src/web/legacy/maker') = await import(path)
      const { Workspace, openFiles } = window.runtime
      const w = new Workspace()
      const { signal } = new AbortController()
      const file = (bytes: number[], name: string) => new File([Uint8Array.from(bytes)], name)
      await openFiles(w, [file(data, 'First.png')], signal)
      const asset = w.selected!.asset
      const lists = await loadMakerFaceLayerLists(
        file(base, '00.unity3d'),
        file(extra, '50.unity3d'),
        signal,
      )
      const archives = new Map(
        [
          file(brow, 'mt_eyebrow_00.unity3d'),
          file(brow, 'mt_eye_white_00.unity3d'),
          file(brow, 'mt_eye_00.unity3d'),
          file(right, 'mt_eye_50.unity3d'),
          file(gradient, 'mt_eye_gradation_00.unity3d'),
          file(brow, 'mt_eye_hi_up_00.unity3d'),
          file(brow, 'mt_eye_hi_down_00.unity3d'),
          file(upper, 'mt_eyeline_up_50.unity3d'),
          file(lower, 'mt_eyeline_down_50.unity3d'),
        ].map((f) => ['chara/' + f.name, f]),
      )
      const load = (s = signal) => loadMakerFaceLayers(asset, lists, archives, false, s)
      const { features, textures, iris } = await load()
      archives.delete('chara/mt_eyeline_up_50.unity3d')
      const errors = []
      for (const action of [() => load(), () => load(AbortSignal.abort())]) {
        try {
          await action()
        } catch (e) {
          errors.push(String(e))
        }
      }
      return {
        features,
        keys: [...lists.nose.keys()],
        formats: Object.values(textures).map((t) => t?.format ?? null),
        red: [textures.eyebrow.pixels[0], textures.sclera.pixels[0]],
        separate: textures.upper !== textures.shadow,
        sharedGradient: iris.left.gradient === iris.right.gradient,
        pupils: [iris.left.main, iris.right.main, iris.upper, iris.lower].map((t) => t.pixels[0]),
        errors,
      }
    },
    {
      data: [
        ...faceCard(201, false, 'KK', undefined, {
          eyelineDownId: 21,
          eyelineUpId: 208,
          pupil: faceRecord(201, false).pupil.map((p, i) => ({
            ...p,
            id: i ? 217 : 4,
            gradMaskId: 2,
          })),
        }),
      ],
      right: [...textureArchive(undefined, undefined, 'Main_217')],
      gradient: [...textureArchive(undefined, undefined, 'Main_2')],
      base: [...characterLists([...faceLayerLists()])],
      extra: [...characterLists([...faceLayerLists(true)])],
      // The same BC1 block is used as color in one bundle and as a blend mask in the other.
      brow: [
        ...textureArchive(
          undefined,
          {
            type: 10,
            count: 1,
            srgb: true,
            pixels: Buffer.of(0, 248, 0, 240, 170, 170, 170, 170),
          },
          'Main_4',
        ),
      ],
      upper: [...textureArchive(undefined, undefined, 'Main_208_201', undefined, 'Shade_208_201')],
      lower: [...textureArchive(undefined, undefined, 'Main_21_201')],
    },
  )
  expect(result.features).toMatchObject({
    headId: 201,
    noseId: 4,
    eyelineDownId: 21,
    doubleTooth: false,
  })
  expect(result.keys).toEqual([4, 3, 2, 1, 0, 201, 200])
  expect(result.formats).toEqual(['rgba8', null, 'rgba8', 'rgba8', 'rgba8', 'rgba8'])
  expect(result.red).toEqual([252, 253])
  expect(result.sharedGradient).toBe(true)
  expect(result.pupils).toEqual([253, 255, 252, 252])
  expect(result.separate).toBe(true)
  expect(result.errors).toEqual([
    expect.stringContaining('mt_eyeline_up_50'),
    expect.stringContaining('AbortError'),
  ])
})
