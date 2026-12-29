import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { fin } from '../tests/formats/pmx/fin'
import { openRuntime } from './browser'

for (const legacy of [true, false]) {
  const version = legacy ? '2.0' : '2.1'
  test(
    'saves and restores both PMX ' + version + ' names across fresh workers',
    async ({ browser, baseURL }) => {
      test.setTimeout(120000)
      const source = fin({ legacy }).bytes
      let bytes = source
      const original = ['Fin', 'Fin EN']
      const edited = ['Fins 🐟', 'Sail']
      for (const [initial, wanted] of [
        [original, edited],
        [edited, original],
      ] as const) {
        const page = await browser.newPage({ baseURL: baseURL! })
        await openRuntime(page)
        const next = page.waitForEvent('download')
        const result = await page.evaluate(
          async ({ data, names }) => {
            const { run, snapshot, Workspace, currentValue, changes, download, copyName } =
              window.runtime
            const url = '/formats/pmx/index.js'
            const { readPmx }: typeof import('../src/formats/pmx') = await import(url)
            const input = new File([Uint8Array.from(data)], 'Fin.pmx', {
              type: 'application/octet-stream',
            })
            const signal = new AbortController().signal
            const { asset } = await run(
              { kind: 'open', source: snapshot(input), name: input.name },
              signal,
            )
            const model = readPmx(new Uint8Array(await asset.source.blob.arrayBuffer()))
            const workspace = new Workspace()
            workspace.add([asset])
            const values = () =>
              asset.fields.map((field) => currentValue(workspace.selected!, field))
            const before = values()
            for (const [i, key] of ['name', 'nameEn'].entries()) {
              workspace.begin(key)
              workspace.move(names[i]!)
              workspace.finish()
            }
            workspace.undo()
            const partial = values()
            workspace.redo()
            const edits = changes(workspace.selected!)
            const { copy } = await run(
              { kind: 'copy', source: workspace.selected!.asset.source, edits },
              signal,
            )
            download(copy, copyName(asset.name, asset.format))
            return {
              format: asset.format,
              version: model.version,
              fields: asset.fields.map((f) => [f.id, f.offset]),
              offsets: [model.name.offset, model.nameEn.offset],
              before,
              partial,
              after: values(),
              edits,
              bones: model.bones.map((b) => [b.name.value, b.parent]),
              materials: model.materials.map((m) => [m.name.value, m.firstIndex, m.indexCount]),
              cloth: model.softBodies.map((s) => [s.anchors.length, s.pins.length]),
            }
          },
          { data: Array.from(bytes), names: wanted },
        )
        const file = await next
        expect(file.suggestedFilename()).toBe('Fin.copy.pmx')
        expect(result.format).toBe('pmx')
        expect(result.version).toBe(version)
        expect(result.fields).toEqual([
          ['name', result.offsets[0]],
          ['nameEn', result.offsets[1]],
        ])
        expect(result.bones).toEqual([
          ['Tip', 1],
          ['Root', -1],
        ])
        expect(result.materials).toEqual([
          ['Port', 0, 3],
          ['Starboard', 3, 3],
        ])
        expect(result.cloth).toEqual(legacy ? [] : [[1, 2]])
        expect(result.before).toEqual(initial)
        expect(result.partial).toEqual([wanted[0], initial[1]])
        expect(result.after).toEqual(wanted)
        expect(result.edits).toEqual([
          { field: 'name', value: wanted[0] },
          { field: 'nameEn', value: wanted[1] },
        ])
        bytes = await readFile(await file.path())
        const start = (data: Buffer) => {
          const second = 21 + data.readInt32LE(17)
          return second + 4 + data.readInt32LE(second)
        }
        expect(bytes.subarray(start(bytes))).toEqual(source.subarray(start(source)))
        await page.close()
      }
      expect(bytes).toEqual(source)
    },
  )
}

test('retains the PMX skeleton and rejects geometry for a model with no faces', async ({
  page,
}) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async (data) => {
      const { snapshot, run } = window.runtime
      const url = '/formats/pmx/index.js'
      const { readPmx }: typeof import('../src/formats/pmx') = await import(url)
      const file = new File([Uint8Array.from(data)], 'Rig.pmx', {
        type: 'application/octet-stream',
      })
      const signal = new AbortController().signal
      const { asset } = await run({ kind: 'open', source: snapshot(file), name: file.name }, signal)
      const model = readPmx(new Uint8Array(await asset.source.blob.arrayBuffer()))
      const error = await run(
        { kind: 'modelGeometry', source: asset.source, inspection: asset.inspection },
        signal,
      ).then(
        () => null,
        (e: Error) => e.message,
      )
      return {
        format: asset.format,
        faces: model.indices.length / 3,
        order: model.order,
        roots: model.bones
          .filter((b) => b.parent === -1)
          .map((b) => [b.id, b.name.value, b.position]),
        error,
      }
    },
    Array.from(fin({ empty: true }).bytes),
  )
  expect(result).toEqual({
    format: 'pmx',
    faces: 0,
    order: [1, 0],
    roots: [[1, 'Root', [0, 0, 0]]],
    error: 'No triangles in this PMX model.',
  })
})
