import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { kite } from '../tests/formats/vrm/kite'
import { parseGlb } from '../src/formats/glb'
import { openRuntime } from './browser'

for (const legacy of [false, true]) {
  const version = legacy ? '0.0' : '1.0'
  test(
    'reopens the VRM ' + version + ' hierarchy and restores the native name',
    async ({ browser, baseURL }) => {
      test.setTimeout(120000)
      const fixture = kite(legacy)
      const source = Buffer.from(fixture.bytes())
      let bytes = source
      const original = legacy ? 'First' : 'Second'
      const edited = 'Tern "III"'
      for (const [initial, wanted] of [
        [original, edited],
        [edited, original],
      ] as const) {
        const page = await browser.newPage({ baseURL: baseURL! })
        await openRuntime(page)
        const next = page.waitForEvent('download')
        const result = await page.evaluate(
          async ({ data, value }) => {
            const { run, snapshot, Workspace, currentValue, changes, download, copyName } =
              window.runtime
            const url = '/assets/transforms.js'
            const { jointPalette }: typeof import('../src/assets/transforms') = await import(url)
            const file = new File([Uint8Array.from(data)], 'Kite.vrm', {
              type: 'model/gltf-binary',
            })
            const signal = new AbortController().signal
            const { asset } = await run(
              { kind: 'open', source: snapshot(file), name: file.name },
              signal,
            )
            const avatar = asset.avatar!
            const hips = avatar.nodes.get(avatar.humanBones.get('hips')!)!
            const anchor = avatar.nodes.get(hips.parent!)!
            const attachment = [...avatar.nodes.values()].find((n) => n.name === 'Attachment')!
            const nodes = new Map(
              [...avatar.nodes.values()].map((n) => {
                const id = BigInt(n.id)
                return [
                  id,
                  { ...n, id, parent: n.parent === null ? null : BigInt(n.parent) },
                ] as const
              }),
            )
            const matrices = new Map<bigint, Float64Array>()
            jointPalette(nodes, [], matrices)
            const world = (id: number) => Array.from(matrices.get(BigInt(id))!.slice(12, 15))
            const space = new Workspace()
            space.add([asset])
            const field = asset.fields.find((f) => f.id === 'name')!
            const read = () => currentValue(space.selected!, field)
            const before = read()
            space.begin(field.id)
            space.move(value)
            space.finish()
            const applied = read()
            space.undo()
            const undone = read()
            space.redo()
            const redone = read()
            const edits = changes(space.selected!)
            const { copy } = await run(
              { kind: 'copy', source: space.selected!.asset.source, edits },
              signal,
            )
            download(copy, copyName(asset.name, asset.format))
            return {
              format: asset.format,
              version: avatar.specVersion,
              front: avatar.front,
              meta: avatar.meta,
              hips: [hips.id, hips.parent, world(hips.id)],
              anchor: [anchor.name, anchor.parent, avatar.roots.includes(anchor.id)],
              attachment: [
                attachment.id,
                attachment.parent,
                world(attachment.id),
                [...avatar.humanBones.values()].includes(attachment.id),
              ],
              before,
              applied,
              undone,
              redone,
              edits,
            }
          },
          { data: Array.from(bytes), value: wanted },
        )
        const file = await next
        expect(file.suggestedFilename()).toBe('Kite.copy.vrm')
        expect(result.format).toBe('vrm')
        expect(result.version).toBe(version)
        expect(result.front).toBe(legacy ? '-Z' : '+Z')
        expect(result.meta).toEqual({ ...fixture.meta, [legacy ? 'title' : 'name']: initial })
        expect(result.hips).toEqual([fixture.id('hips'), fixture.pivot, [0, 1, 0]])
        expect(result.anchor).toEqual(['Anchor', null, true])
        expect(result.attachment).toEqual([fixture.rest, fixture.id('hips'), [0, 1, 1], false])
        expect([result.before, result.applied, result.undone, result.redone]).toEqual([
          initial,
          wanted,
          initial,
          wanted,
        ])
        expect(result.edits).toEqual([{ field: 'name', value: wanted }])
        bytes = await readFile(await file.path())
        const { json, binary } = parseGlb(bytes)
        expect(json).toContain(JSON.stringify(wanted))
        expect(binary).toEqual(parseGlb(source).binary)
        await page.close()
      }
      expect(bytes).toEqual(source)
    },
  )
}

test('retains the editable name and source after a VRM topology error', async ({ page }) => {
  const sample = kite()
  sample.primitives[0]!.mode = 1
  const source = sample.bytes()
  await openRuntime(page)
  const result = await page.evaluate(async (data) => {
    const { snapshot, run, Workspace, currentValue, changes } = window.runtime
    const file = new File([Uint8Array.from(data)], 'Lines.vrm', { type: 'model/gltf-binary' })
    const signal = new AbortController().signal
    const { asset } = await run({ kind: 'open', source: snapshot(file), name: file.name }, signal)
    const space = new Workspace()
    space.add([asset])
    const error = await run(
      { kind: 'avatarGeometry', source: asset.source, inspection: asset.inspection },
      signal,
    ).then(
      () => null,
      (e: Error) => e.message,
    )
    const field = asset.fields.find((f) => f.id === 'name')!
    const name = currentValue(space.selected!, field)
    space.begin(field.id)
    space.move('Lines')
    space.finish()
    const { copy } = await run(
      { kind: 'copy', source: asset.source, edits: changes(space.selected!) },
      signal,
    )
    const reopened = await run({ kind: 'open', source: snapshot(copy), name: file.name }, signal)
    return {
      error,
      name,
      reopened: reopened.asset.avatar?.name,
      original: Array.from(new Uint8Array(await asset.source.blob.arrayBuffer())),
    }
  }, Array.from(source))
  expect(result.error).toContain('triangle topology')
  expect(result.name).toBe('Second')
  expect(result.reopened).toBe('Lines')
  expect(result.original).toEqual(Array.from(source))
})
