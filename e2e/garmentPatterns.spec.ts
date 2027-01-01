import { expect, test } from '@playwright/test'
import { encode } from '@msgpack/msgpack'
import { sampleCard, sampleCoordinate } from '../tests/fixtures/kk'
import { garmentList } from '../tests/assets/garmentList'
import { characterList } from '../tests/assets/patternFixture'
import { textureArchive } from '../tests/assets/textureFixture'
import { openRuntime } from './browser'

test('resolves garment patterns by list ID and archive path in the file worker', async ({
  page,
}) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async ({ base, extra, main, thumbnail }) => {
      const path = '/web/legacy/maker.js'
      const {
        loadMakerGarmentPatterns,
        loadMakerGarmentTextures,
      }: typeof import('../src/web/legacy/maker') = await import(path)
      const { signal } = new AbortController()
      const file = (bytes: number[], name: string) =>
        new File([Uint8Array.from(bytes)], name + '.unity3d')
      const lists = [file(extra, '50'), file(base, '00')]
      const patterns = await loadMakerGarmentPatterns(lists, signal)
      const archives = new Map([
        ['chara/mt_pattern_00.unity3d', file(main, 'mt_pattern_00')],
        ['chara/thumb/mt_pattern_00.unity3d', file(thumbnail, 'mt_pattern_00')],
      ])
      const load = (ids: number[], kind: 'main' | 'thumbnail', compressed = true) =>
        loadMakerGarmentTextures(archives, patterns, new Set(ids), kind, compressed, signal)
      const images = await load([0, 36], 'main')
      const thumbs = await load([36], 'thumbnail')
      const decoded = await load([36], 'main', false)
      const failures: string[] = []
      for (const action of [
        () => load([201], 'main'),
        () => load([127], 'thumbnail'),
        () => load([37], 'main'),
        () => loadMakerGarmentPatterns([...lists, lists[0]!], signal),
        () => loadMakerGarmentPatterns(lists, AbortSignal.abort()),
      ]) {
        try {
          await action()
        } catch (error) {
          failures.push((error as Error).name)
        }
      }
      return {
        order: [...patterns.keys()].slice(-2),
        count: patterns.size,
        empty: images.get(0) === null,
        packed: images.get(36)?.format,
        thumb: thumbs.get(36)?.pixels[0],
        color: [...decoded.get(36)!.pixels.subarray(0, 4)],
        failures,
      }
    },
    {
      base: Array.from(
        characterList(
          'mt_pattern_00',
          garmentList(
            0,
            Array.from({ length: 39 }, (_, i) => i),
          ),
        ),
      ),
      extra: Array.from(characterList('mt_pattern_50', garmentList(50, [201, 200]))),
      main: Array.from(textureArchive(undefined, undefined, 'pattern37')),
      thumbnail: Array.from(
        textureArchive(
          undefined,
          { type: 3, count: 1, pixels: Buffer.alloc(48, 17) },
          'thumb_pattern37',
        ),
      ),
    },
  )
  expect(result).toEqual({
    order: [201, 200],
    count: 41,
    empty: true,
    packed: 'bc3',
    thumb: 17,
    color: [255, 0, 0, 255],
    failures: ['Error', 'Error', 'Error', 'Error', 'AbortError'],
  })
})

function patternCard(id: number) {
  const group = {
    baseColor: [0.625, 0.75, 0.875, 0.5],
    pattern: 0,
    patternColor: [0.125, 0.25, 0.375, 0.875],
    tiling: [0.5, 0.5],
  }
  function outfit(pattern: number) {
    const parts = Array.from({ length: 9 }, (_, i) => ({
      colorInfo: [group, group, group, { ...group, pattern: i === 0 ? pattern : 0 }],
    }))
    return sampleCoordinate(false, encode({ version: '0.0.1', parts }, { forceFloat32: true }))
  }
  const status = encode(
    {
      version: '0.0.0',
      coordinateType: 1,
      eyesPtn: 0,
      eyesOpenMax: 0.25,
      mouthOpenMax: 0.5,
      eyesBlink: true,
    },
    { forceFloat32: true },
  )
  const sets = Array<Uint8Array>(7).fill(outfit(0))
  sets[1] = outfit(id)
  return sampleCard('KK', false, status, undefined, undefined, sets)
}

test('reopens a resized pattern edit only on the matching live garment surface', async ({
  page,
}) => {
  await openRuntime(page)
  const output = await page.evaluate(
    async (bytes) => {
      const path = '/web/legacy/maker.js'
      const { sharesMakerAssembly }: typeof import('../src/web/legacy/maker') = await import(path)
      const { signal } = new AbortController()
      const { Workspace, openFiles, changes, run } = window.runtime
      const w = new Workspace()
      const open = async (file: Blob) => {
        const { loaded, errors } = await openFiles(w, [new File([file], 'Outfit.png')], signal)
        if (errors.length) throw errors[0]!.cause
        return loaded[0]!
      }
      const original = await open(new Blob([Uint8Array.from(bytes)]))
      w.commitFields([{ field: 'coordinate.1.clothes.0.colorInfo.3.pattern', value: 201 }])
      const { copy } = await run(
        { kind: 'copy', source: original.source, edits: changes(w.selected!) },
        signal,
      )
      const saved = await open(copy)
      const active = { face: true, eyes: true, garmentColors: [{ part: 0, subpart: 2 }] } as const
      const live = { ...active, garmentPatterns: [0, 201] }
      return {
        bytes: Array.from(new Uint8Array(await copy.arrayBuffer())),
        forward: await sharesMakerAssembly(original, saved, signal, live),
        reverse: await sharesMakerAssembly(saved, original, signal, live),
        baked: await sharesMakerAssembly(original, saved, signal, active),
        wrongPart: await sharesMakerAssembly(original, saved, signal, {
          ...live,
          garmentColors: [{ part: 0, subpart: 1 }],
        }),
        missing: await sharesMakerAssembly(original, saved, signal, {
          ...live,
          garmentPatterns: [0],
        }),
      }
    },
    Array.from(patternCard(0)),
  )
  expect(output).toEqual({
    bytes: Array.from(patternCard(201)),
    forward: true,
    reverse: true,
    baked: false,
    wrongPart: false,
    missing: false,
  })
})
