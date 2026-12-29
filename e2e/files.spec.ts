import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { Workspace } from '../src/document/workspace'
import { sampleMotion } from '../tests/fixtures/vmd'
import { sampleTimeline } from '../tests/fixtures/timeline'
import { sampleCard } from '../tests/fixtures/kk'
import { sampleStudio } from '../tests/fixtures/studio'
import { sampleOutfit } from '../tests/fixtures/outfit'
import { sampleVrma } from '../tests/fixtures/vrma'
import { openRuntime } from './browser'

declare global {
  interface Window {
    documents: Workspace
  }
}

async function open(page: Page, input: Uint8Array, name: string) {
  await openRuntime(page)
  const result = await page.evaluate(
    async ({ bytes, name }) => {
      const { openFiles, Workspace } = window.runtime
      window.documents = new Workspace()
      const { loaded, errors } = await openFiles(
        window.documents,
        [new File([new Uint8Array(bytes)], name)],
        new AbortController().signal,
      )
      if (errors.length) throw errors[0]!.cause
      const asset = loaded[0]!
      return {
        name: asset.name,
        sections: asset.sections,
        isolated: crossOriginIsolated,
        inspection: asset.inspection?.bytes.length,
      }
    },
    { bytes: [...input], name },
  )
  expect(result.name).toBe(name)
  expect(result.isolated).toBe(false)
  return result
}

async function save(page: Page) {
  const downloaded = page.waitForEvent('download')
  const result = await page.evaluate(() =>
    window.runtime.saveCopy(window.documents, new AbortController().signal),
  )
  const file = await downloaded
  expect(await file.failure()).toBeNull()
  expect(file.suggestedFilename()).toBe(result.name)
  const bytes = await readFile(await file.path())
  expect(bytes.length).toBe(result.size)
  return bytes
}

async function change(page: Page, id: string, value: string | number) {
  return page.evaluate(
    ({ id, value }) => {
      const doc = window.documents
      doc.begin(id)
      const previous = doc.preview!.value
      doc.move(value)
      doc.finish()
      return previous
    },
    { id, value },
  )
}

async function camera(page: Page) {
  return page.evaluate(async () => {
    const path = '/formats/vmd/index.js'
    const { cameraSampler }: typeof import('../src/formats/vmd') = await import(path)
    const item = window.documents.selected!
    const fields = item.asset.fields as readonly import('../src/formats/vmd').CameraField[]
    const camera = cameraSampler(fields)
    const values = new Map(item.writes.map((write) => [write.field, Number(write.value)]))
    return {
      sample: camera.sample(15, values),
      keys: fields.map((key) => [
        key.frame,
        key.projection,
        window.runtime.currentValue(item, key),
      ]),
    }
  })
}

test('two camera edits survive a cold restart, with all unrelated bytes unchanged', async ({
  browser,
  baseURL,
}) => {
  const first = await browser.newContext({ baseURL: baseURL! })
  const page = await first.newPage()
  const original = Buffer.from(sampleMotion())
  const { sections } = await open(page, original, 'Motion.vmd')
  expect(sections).toEqual(expect.arrayContaining(['Lights 1', 'Self-shadow 1']))
  expect(await camera(page)).toEqual({
    sample: 40,
    keys: [
      [0, 0, 30],
      [30, 1, 50],
    ],
  })
  await page.evaluate(() => {
    const doc = window.documents
    doc.duplicate()
    doc.begin('camera/1/fov')
    doc.move(17)
    doc.cancel()
  })
  expect(await change(page, 'camera/1/fov', 42)).toBe(50)
  expect((await camera(page)).sample).toBe(36)
  await page.evaluate(() => window.documents.undo())
  expect((await camera(page)).keys[1]).toEqual([30, 1, 50])
  await page.evaluate(() => window.documents.redo())
  expect((await camera(page)).keys[1]).toEqual([30, 1, 42])
  await page.evaluate(() => window.documents.select(window.documents.items[0]!.id))
  expect((await camera(page)).keys[1]).toEqual([30, 1, 50])
  await page.evaluate(() => window.documents.select(window.documents.items[1]!.id))
  const expected = Buffer.from(original)
  expected.writeUInt32LE(42, 179)
  const copy = await save(page)
  expect(copy).toEqual(expected)
  await first.close()
  const second = await browser.newContext({ baseURL: baseURL! })
  const fresh = await second.newPage()
  await open(fresh, copy, 'Reopened.vmd')
  expect((await camera(fresh)).keys[1]).toEqual([30, 1, 42])
  await change(fresh, 'camera/0/fov', 35)
  expect((await camera(fresh)).sample).toBe(38.5)
  expected.writeUInt32LE(35, 118)
  expect(await save(fresh)).toEqual(expected)
  await second.close()
})

test('preserves both source instants while the display frame changes', async ({ page }) => {
  await open(page, sampleTimeline(), 'Time.xml')
  const result = await page.evaluate(async () => {
    const time = '/timeline/time.js',
      curve = '/timeline/curve.js'
    const { collisions, decimalTime, frameAt }: typeof import('../src/timeline/time') =
      await import(time)
    const { timeScaleSampler }: typeof import('../src/timeline/curve') = await import(curve)
    const doc = window.documents
    const track = doc.selected!.asset.timeScales![0]!
    const key = track.keys[1]!
    const sample = decimalTime('1.0000038')
    const before = timeScaleSampler(track)(sample)
    doc.begin(key.id)
    doc.move(0.123)
    doc.finish()
    const value = Number(doc.selected!.writes[0]!.value)
    const after = timeScaleSampler({
      ...track,
      keys: track.keys.map((k) => (k.id === key.id ? { ...k, value } : k)),
    })
    return {
      before,
      mid: after(sample),
      last: after(key.time),
      frames: [30, 48000, 1000000].map((rate) => [
        Number(frameAt(key.time, rate)),
        collisions(track, rate)[0]?.keyIds.length ?? 0,
      ]),
    }
  })
  expect(result).toEqual({
    before: 0.75,
    mid: 0.5615,
    last: 0.123,
    frames: [
      [30, 2],
      [48000, 2],
      [1000008, 0],
    ],
  })
  const copy = await save(page)
  const expected = Buffer.from(sampleTimeline()).toString().replace('value="0.5"', 'value="0.123"')
  expect(copy.toString()).toBe(expected)
  await open(page, copy, 'Reopened.xml')
  expect(await change(page, 'track/0/key/0', 0.8)).toBe(1)
  expect((await save(page)).toString()).toBe(
    expected.replace('time="1" value="1">', 'time="1" value="0.8">'),
  )
})

test('cancels a preview or commits multiple moves as one undoable change', async ({ page }) => {
  await open(page, sampleMotion(), 'Camera.vmd')
  const steps = await page.evaluate(async () => {
    const doc = window.documents
    const { changes, saveCopy } = window.runtime
    const start = doc.revision
    function drag() {
      doc.begin('camera/0/fov')
      for (let i = 1; i <= 6; i++) doc.move(30 + i)
    }
    drag()
    const preview = doc.preview!.value
    const blocked = await saveCopy(doc, new AbortController().signal).then(
      () => false,
      () => true,
    )
    doc.cancel()
    const cancelled = changes(doc.selected!)
    drag()
    doc.finish()
    const count = doc.revision - start
    const committed = changes(doc.selected!)
    doc.undo()
    return { preview, blocked, cancelled, count, committed, undone: changes(doc.selected!) }
  })
  expect(steps).toEqual({
    preview: 36,
    blocked: true,
    cancelled: [],
    count: 1,
    committed: [{ field: 'camera/0/fov', value: 36 }],
    undone: [],
  })
  expect((await camera(page)).keys[0]).toEqual([0, 0, 30])
})

test('reads source windows and preserves active work after a rejected import', async ({ page }) => {
  const input = sampleMotion()
  await open(page, input, 'Motion.vmd')
  await change(page, 'camera/0/fov', 52)
  const result = await page.evaluate(async () => {
    const { run, openFiles } = window.runtime
    const { source } = window.documents.selected!.asset
    const signal = new AbortController().signal
    async function read(offset: number, length: number) {
      const { bytes } = await run(
        {
          kind: 'read',
          source,
          range: {
            token: source.token,
            version: source.version,
            size: source.size,
            offset,
            length,
          },
        },
        signal,
      )
      return [...bytes]
    }
    const { errors } = await openFiles(
      window.documents,
      [new File([source.blob.slice(0, 183)], 'Cut.vmd')],
      signal,
    )
    return {
      head: await read(0, 4),
      tail: await read(201, 32),
      field: await read(118, 4),
      error: String(errors[0]?.cause),
    }
  })
  expect(result.head).toEqual([86, 111, 99, 97])
  expect(result.tail).toEqual([...input.slice(201)])
  expect(result.field).toEqual([30, 0, 0, 0])
  expect(result.error).toContain('Truncated')
  expect((await camera(page)).keys[0]).toEqual([0, 0, 52])
  expect((await save(page)).readUInt32LE(118)).toBe(52)
})

test('keeps large inspection windows in a worker and discards a cancelled load', async ({
  page,
}) => {
  const bytes = Buffer.concat([Buffer.from(sampleMotion()), Buffer.alloc(65536, 0xab)])
  expect((await open(page, bytes, 'Large.vmd')).inspection).toBeUndefined()
  const tail = await page.evaluate(async () => {
    const { source } = window.documents.selected!.asset
    const { bytes } = await window.runtime.run(
      {
        kind: 'read',
        source,
        range: {
          token: source.token,
          version: source.version,
          size: source.size,
          offset: 65737,
          length: 32,
        },
      },
      new AbortController().signal,
    )
    return [...bytes]
  })
  expect(tail).toEqual(Array(32).fill(0xab))
  await change(page, 'camera/0/fov', 41)
  const worker = /file\.worker-[\w-]+\.js/
  const started = page.waitForRequest(worker)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(
    worker,
    async (route) => {
      await gate
      await route.continue()
    },
    { times: 1 },
  )
  try {
    const pending = page.evaluate(
      async (input) => {
        const control = new AbortController()
        window.addEventListener('cancel-read', () => control.abort(), { once: true })
        const file = new File([new Uint8Array(input)], 'Card.png')
        return window.runtime.openFiles(window.documents, [file], control.signal).then(
          () => '',
          (error: DOMException) => error.name,
        )
      },
      [...sampleCard()],
    )
    await started
    await page.evaluate(() => window.dispatchEvent(new Event('cancel-read')))
    expect(await pending).toBe('AbortError')
  } finally {
    release()
  }
  expect((await camera(page)).keys[0]).toEqual([0, 0, 41])
  bytes.writeUInt32LE(41, 118)
  expect((await save(page)).equals(bytes)).toBe(true)
})

test('blocks a stale save or replacement from reaching a different instance', async ({ page }) => {
  await open(page, sampleMotion(), 'Motion.vmd')
  const downloads: string[] = []
  page.on('download', (file) => downloads.push(file.suggestedFilename()))
  const errors = await page.evaluate(async () => {
    const { saveCopy, replaceFile } = window.runtime
    const doc = window.documents
    const signal = new AbortController().signal
    const file = new File([doc.selected!.asset.source.blob], 'Other.vmd')
    const message = (e: unknown) => String(e)
    const save = saveCopy(doc, signal).then(() => '', message)
    const replace = replaceFile(doc, file, signal).then(() => '', message)
    doc.duplicate()
    return Promise.all([save, replace])
  })
  expect(errors[0]).toContain('Document changed')
  expect(errors[1]).toContain('active document changed')
  expect(downloads).toEqual([])
})

for (const [kind, input, field, value, name] of [
  ['KK character', sampleCard(), 'b0', 1.13, 'Edited.png'],
  ['KKS character', sampleCard('KKS'), 'b0', -0.16, 'Sun.png'],
  ['KK outfit', sampleOutfit(), 'name', 'Spring travel', 'Clothes.png'],
  ['Studio scene', sampleStudio(), 'camera/fov', 29, 'Scene.png'],
  ['VRMA clips', sampleVrma(), 'animation/1/channel/1/key/3', 0.375, 'Motion.vrma'],
] as const) {
  test(kind + ' writes and reopens a native copy', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await open(page, input, name)
    const prior = await change(page, field, value)
    const copy = await save(page)
    await open(page, copy, name)
    const stored = typeof value === 'number' ? Math.fround(value) : value
    expect(stored).not.toEqual(prior)
    expect(await change(page, field, prior)).toEqual(stored)
    await open(page, await save(page), name)
    expect(await change(page, field, value)).toEqual(prior)
  })
}
