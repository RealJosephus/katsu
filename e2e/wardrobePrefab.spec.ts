import { test, expect } from '@playwright/test'
import { openRuntime } from './browser'
import { archive } from '../tests/assets/archive'
import { controllerFixture, controllerId } from '../tests/assets/wardrobeControllerFixture'
import { child, parent } from '../tests/assets/rigFixture'
import { textureArchive } from '../tests/assets/textureFixture'
import { wardrobeSheet } from '../tests/fixtures/wardrobePackage'

test('opens just the chosen wardrobe prefab and transfers both renderer types from its own bundle', async ({
  page,
}) => {
  await openRuntime(page)
  const input = archive([
    {
      name: 'manifest.xml',
      bytes: Buffer.from('<manifest schema-ver="1"><guid>closet</guid></manifest>'),
    },
    {
      name: wardrobeSheet,
      bytes: Buffer.from(
        '105\n1\n\nID,Name,MainAB,MainData,OverBodyMaskAB,OverBodyMask\n5,Coat,items/wardrobe.bundle,Coat,items/cover.bundle,Mask\n6,Empty,items/wardrobe.bundle,Empty,0,0',
      ),
    },
    {
      name: 'abdata/list/characustom/accessory.csv',
      bytes: Buffer.from(
        '123\n1\n\nID,Parent,MainAB,MainData\n1,Pin,items/wardrobe.bundle,Coat\n2,null,items/wardrobe.bundle,Coat',
      ),
    },
    {
      name: 'abdata/items/wardrobe.bundle',
      bytes: Buffer.from(
        controllerFixture(
          { layout: 'sleeves' },
          { layout: 'implant', implantSource: child, target: parent },
          { layout: 'outline', line: true },
        ),
      ),
      method: 8,
    },
    {
      name: 'abdata/items/cover.bundle',
      bytes: Buffer.from(
        textureArchive(
          undefined,
          {
            type: 10,
            count: 1,
            srgb: true,
            pixels: Buffer.of(0, 0, 255, 255, 228, 228, 228, 228),
          },
          'Mask',
          [['Mask', 3n]],
        ),
      ),
    },
  ]).bytes
  const result = await page.evaluate(async (data) => {
    const module = '/web/legacy/maker.js'
    const {
      WardrobeIndex,
      createMakerWardrobeSources,
      createMakerBoneList,
      wardrobeVisibility,
      accessoryReferences,
      loadMakerWardrobePackage,
      loadMakerAccessorySettings,
      loadMakerProfile,
    }: typeof import('../src/web/legacy/maker') = await import(module)
    const { openFiles, Workspace } = window.runtime
    const { signal } = new AbortController()
    const { loaded, errors } = await openFiles(
      new Workspace(),
      [new File([Uint8Array.from(data)], 'Closet.zipmod')],
      signal,
    )
    if (errors.length) throw errors[0]!.cause
    const pkg = loaded[0]!
    const index = new WardrobeIndex([await loadMakerWardrobePackage(pkg, signal)])
    const source = createMakerWardrobeSources([pkg], [])
    const config = new File(
      [
        '<System><Etc><loadHeadAccessory>False</loadHeadAccessory><loadAllAccessory>True</loadAllAccessory></Etc></System>',
      ],
      'system.xml',
    )
    const accessories = await loadMakerAccessorySettings(config, signal)
    if (accessories.loadHeadAccessory || !accessories.loadAllAccessory)
      throw new Error('Accessory settings')
    const coat = index.resolve({ guid: 'closet', category: 105, slot: 5 }).candidates[0]!
    const plugin = {
      GUID: 'com.deathweasel.bepinex.forcehighpoly',
      Name: 'Force High Poly',
      Version: '1.2.2',
      Path: 'BepInEx/plugins/KK_ForceHighPoly.dll',
    }
    const implant = {
      GUID: 'com.rclcircuit.bepinex.modboneimplantor',
      Name: 'Mod Bone Implantor',
      Version: '1.1.2',
      Path: 'BepInEx/plugins/ModBoneImplantor.dll',
    }
    for (const enabled of [false, true]) {
      const input = (path: string, value: string) => ({
        path,
        file: new File([value], path.split('/').at(-1)!),
      })
      const profile = await loadMakerProfile(
        [
          input('BepInEx/Koikatu_PluginList.json', JSON.stringify([plugin, implant])),
          input(plugin.Path, 'test'),
          input(implant.Path, 'test'),
          input('BepInEx/config/' + plugin.GUID + '.cfg', '[Config]\nHigh poly mode = ' + enabled),
        ],
        signal,
      )
      const models = createMakerWardrobeSources([pkg], [], { detail: 'low', profile, accessories })
      const choice = await models.resolve(coat, 'main', signal)
      const model = await models.prefab(coat, signal, structuredClone(choice.candidates[0]))
      if (
        profile.forceHighPoly !== enabled ||
        model.target.asset !== 'Coat' ||
        model.assetName !== (enabled ? 'Coat' : 'Coat_low') ||
        model.binding.pathId !== (enabled ? 1n : 71n) ||
        model.scene.parts.length !== (enabled ? 3 : 0)
      )
        throw new Error('Changed model detail')
      if (enabled) {
        const body = createMakerBoneList([{ name: 'Main', parent: -1 }], 'body', 0, 0)
        const assigned = model.assign({ body })
        const mounted = model.mount({ body, firstNode: 1, bodyTop: 0 })
        const visibility = wardrobeVisibility([
          mounted.layer,
          null,
          null,
          null,
          null,
          null,
          null,
          null,
          null,
        ])
        const status = { clothesState: Array<number>(9).fill(0), shoesType: 0, showAccessory: [] }
        const { bodyMask, braMask, innerMask } = visibility.masks
        if (
          (await models.mask(braMask, false, signal)) ||
          (await models.mask(innerMask, false, signal))
        )
          throw new Error('Expected absent mask')
        const loaded = await models.mask(bodyMask, false, signal)
        if (loaded?.kind !== 'texture') throw new Error('Missing body mask')
        const map = bodyMask.map(loaded.object.texture, 'disabled')
        if (map.colorSpace !== 'srgb' || map.maxAnisotropy !== 1 || map.image.pixels[9] !== 128)
          throw new Error('Changed coverage mask decoding')
        let foreign = ''
        try {
          await source.mask(bodyMask, false, signal)
        } catch (error) {
          foreign = String(error)
        }
        if (!foreign.includes('different source set'))
          throw new Error('Unexpected cross-snapshot binding')
        const controls = {
          parts: [{ sleevesType: 1 }],
          hideBraOpt: [false, false],
          hideShortsOpt: [false, false],
        }
        const initial = visibility.evaluate(status, controls)
        const clothesState = visibility.states.change(status.clothesState, {
          kind: 'previous',
          slot: 0,
        })
        const hidden = initial.update({ ...status, clothesState }, controls)
        if (
          clothesState[0] !== 3 ||
          initial.channels.join() !== '1,1' ||
          hidden.channels.join() !== '1,1' ||
          hidden.update({ ...status, clothesState }, controls, true).channels.join() !== '0,0' ||
          initial.garments[0]?.nodes.size !== mounted.indices.size
        )
          throw new Error('Changed mounted wardrobe visibility')
        const { roots, nodes } = model.scene.hierarchy
        const branch = nodes.get(roots[0]!)!.children[0]!
        if (
          mounted.indices.get(branch) !== 1 ||
          mounted.root !== 2 ||
          mounted.nodes[1]?.parent !== 0 ||
          mounted.skin(901n).bones.join(',') !== '1,0'
        )
          throw new Error('Changed implanted wardrobe mount')
        if (
          assigned.kind !== 'body' ||
          assigned.implants.nodes[0]?.parent !== 0 ||
          assigned.assigned.get(901n)?.skin().bones.join(',') !== '1,0' ||
          assigned.assigned.get(902n)?.skin().bones.join(',') !== '0,1'
        )
          throw new Error('Changed implanted bone assignment')
      }
    }
    const open = async (slot: number) => {
      const r = index.resolve({ guid: 'closet', category: 105, slot }).candidates[0]!
      const { scene, binding, materialTexture, bind, assign } = await source.prefab(r, signal)
      const { components, issues, options, assignWeights } = bind()
      if (slot === 5) {
        const skeleton = createMakerBoneList(
          [
            { name: 'Main', parent: -1 },
            { name: 'Trim', parent: 0 },
          ],
          'body',
          0,
          0,
        )
        const weights = assignWeights(skeleton)
        const outfit = assign({ body: skeleton })
        if (
          outfit.kind !== 'body' ||
          outfit.assigned.get(901n)?.rootBone !== 0 ||
          outfit.lines[0] !== scene.lines[0]
        )
          throw new Error('Changed body assignment')
        const input = weights.assigned.get(901n)?.skin()
        if (
          weights.assigned.size !== 1 ||
          input?.bones.join(',') !== '1,0' ||
          input.positions !== scene.parts[0]!.mesh.positions
        )
          throw new Error('Changed Maker skin binding')
        const accessory = components[2]
        if (
          accessory?.kind !== 'accessory' ||
          scene.lines.length !== 1 ||
          accessory.renderers.rendNormal[0] !== scene.lines[0] ||
          scene.lines[0]!.gradient.stops[1]?.alphaTime !== 40003
        )
          throw new Error('Lost line renderer binding')
      }
      const active = components.map((entry) => {
        if (entry?.kind !== 'clothes') return null
        const request = {
          parts: [{ sleevesType: 1 }],
          hideBraOpt: [false, false],
          hideShortsOpt: [false, false],
        }
        const first = options(entry.source.pathId, request, 0)
        const next = first.update({ ...request, parts: [{ sleevesType: 2 }] }, 0)
        return [
          first.parts.length,
          next.parts.length,
          next.parts[0] === entry.renderers.rendNormal01[0],
          first.nodes.get(1n)?.writer,
        ]
      })
      const pixels: number[][] = []
      for (const id of scene.materials.keys()) {
        const read = materialTexture(id, 0)
        for (const compressed of [true, false]) {
          const part = await read(0, compressed, signal)
          if (part.nextLevel !== null || part.objectName !== 'Cloth')
            throw new Error('Unexpected image')
          pixels.push([...part.texture.pixels])
        }
      }
      return {
        pixels,
        active,
        issues: issues.map((i) => [i.index, i.reason]),
        scripts: scene.behaviours.map(({ pathId, slot, controller }) => [
          pathId.toString(),
          slot,
          controller.kind,
          controller.kind === 'clothes' ? controller.fields.rendNormal01.map(String) : null,
        ]),
        key: binding.key,
        materials: [...scene.materials.values()].map((m) => [
          m.name,
          m.queue,
          scene.shaders.get(m.shader.pathId)?.name,
          m.textures.map((t) => [t.name, t.value.texture.kind, t.property]),
        ]),
        names: [...scene.hierarchy.nodes.values()].map((n) => n.name),
        parts: scene.parts.map((p) => [
          p.kind,
          p.enabled,
          p.mesh.positions.length,
          [...p.mesh.indices],
          p.rig.rendererWorld.length,
          p.kind === 'skinned' ? p.rig.world.length : p.rig.materials.length,
        ]),
      }
    }
    for (const slot of [1, 2]) {
      const r = index.resolve({ guid: 'closet', category: 123, slot }).candidates[0]!
      const model = await source.prefab(r, signal)
      const head = createMakerBoneList(
        [
          { name: 'Trim', parent: -1 },
          { name: 'Main', parent: 0 },
        ],
        'head',
        0,
        1,
      )
      const linked = model.assign({ head })
      const identity = Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
      const row = [
        [0, 0, 0],
        [0, 0, 0],
        [1, 1, 1],
      ]
      const mounted = model.mount({
        head,
        bodyTop: 0,
        firstNode: 2,
        references: accessoryReferences(new Map(), new Map([['a_n_mouth', 1]])),
        accessory: { parentKey: 'a_n_mouth', addMove: [row, row] },
      })
      const pose = mounted.pose([identity, identity.with(12, 5)])
      const rigid = mounted.skin(23n)
      if (
        mounted.parent !== 1 ||
        !mounted.accessory?.partsOfHead ||
        mounted.assignment.kind !== linked.kind ||
        mounted.skin(901n).bones.join(',') !== (slot === 1 ? '3,2' : '0,1') ||
        rigid.culling?.root !== 3 ||
        rigid.basis?.normals !== 'inverse-transpose' ||
        pose.source.get(model.scene.hierarchy.roots[0]!) !== pose.world[mounted.root] ||
        pose.world.length !== 4
      )
        throw new Error('Changed accessory mount')
      if (slot === 1 && (linked.kind !== 'local' || linked.retained !== model.scene.parts))
        throw new Error('Changed local attachment')
      if (
        slot === 2 &&
        (linked.kind !== 'head' || linked.assigned.get(901n)?.skin().bones.join(',') !== '0,1')
      )
        throw new Error('Changed head assignment')
    }
    return [await open(5), await open(6)]
  }, Array.from(input))
  expect(result).toEqual([
    {
      key: 'items/coat.prefab',
      active: [[0, 2, true, 'objSleeves03'], null, null],
      issues: [[1, 'missing']],
      scripts: [
        [controllerId.toString(), 4, 'clothes', ['901', 'null', '23', '901']],
        [(controllerId - 1n).toString(), 5, 'implant', null],
        [(controllerId - 2n).toString(), 6, 'accessory', null],
      ],
      pixels: [[0, 248, 0, 0, 0, 0, 0, 0], Array(16).fill([255, 0, 0, 255]).flat()],
      materials: [
        [
          'Weave',
          3040,
          'Example/Fabric',
          [
            ['_Cloth', 'local', 0],
            ['_Unassigned', 'null', 'undeclared'],
            ['_Missing', 'missing', 'undeclared'],
          ],
        ],
      ],
      names: ['Main', 'Trim'],
      parts: [
        ['skinned', true, 15, [0, 1, 2, 2, 4, 3], 16, 32],
        // The second mesh is mirrored and reverses the winding of both triangles.
        ['skinned', true, 15, [1, 0, 2, 2, 3, 4], 16, 32],
        ['rigid', false, 15, [0, 1, 2, 2, 4, 3], 16, 2],
      ],
    },
    {
      key: 'items/empty.prefab',
      active: [],
      issues: [],
      materials: [],
      pixels: [],
      names: ['Empty'],
      parts: [],
      scripts: [],
    },
  ])
})
