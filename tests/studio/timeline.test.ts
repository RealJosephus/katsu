import { encode, decode } from '@msgpack/msgpack'
import { it, expect } from 'vitest'
import { sampleTimeline } from '../fixtures/timeline'
import { sampleStudio } from '../fixtures/studio'
import { inspectFile, prepareCopy, verifyCopy } from '../../src/document/files'
import { snapshot } from '../../src/io/patch'

const xml = Buffer.from(sampleTimeline()).toString()
const spare = Uint8Array.of(0x92, 0xff, 0x21, 0, 1)

it('distinguishes a global clock, a native root and a dangling guide path', async () => {
  const track = (index: number) =>
    '<interpolable owner="Timeline" id="guideObjectPos" objectIndex="' +
    index +
    '" guideObjectPath="" />'
  const bytes = scene(xml.replace('</root>', track(0) + track(9) + '</root>'))
  const file = await inspectFile(snapshot(new Blob([bytes])), 'Tracks.png')
  expect(file.trackLinks).toMatchObject([
    { id: 'track/0', keys: 2, source: 'Scene', target: 'global', bound: true },
    { id: 'track/1', source: 'Index 0', target: 'Object 10 · root', bound: true },
    { id: 'track/2', source: 'Index 9', target: 'Missing object at index 9', bound: false },
  ])
  const { copy } = await prepareCopy(file.source, [{ field: 'track/0/key/1', value: 0.1234 }])
  expect((await inspectFile(snapshot(copy), 'Reopen.png')).trackLinks).toEqual(file.trackLinks)
})

function scene(text = xml, version = 0, fov = 23, tail = spare) {
  const body = Buffer.from(sampleStudio())
  body.writeFloatLE(fov, 513)
  const data = encode({
    prior: [2, { metadata: 'kept' }],
    timeline: [version, { opaque: spare, sceneInfo: text, additional: 17 }],
    later: [6, { untouched: tail }],
  })
  const head = Buffer.alloc(13)
  head.write('\x04KKEx')
  head.writeInt32LE(3, 5)
  head.writeInt32LE(data.length, 9)
  return Buffer.concat([body, head, data])
}

it('rebuilds the XML, its string and KKEx sizes without reverting a fixed camera field', async () => {
  const original = scene()
  const file = await inspectFile(snapshot(new Blob([original])), 'Scene.png')
  const target = file.fields.at(-1)!
  expect(target).toMatchObject({ id: 'track/0/key/1', unit: 'scale', value: 0.5 })
  expect(original.toString('utf8', target.offset, target.offset + 3)).toBe('0.5')
  const edits = [
    { field: target.id, value: 0.123456 },
    { field: 'camera/fov', value: 29 },
  ]
  const { copy } = await prepareCopy(file.source, edits)
  const next = xml.replace('value="0.5"', 'value="0.123456"')
  const bytes = Buffer.from(await copy.arrayBuffer())
  expect(bytes.equals(scene(next, 0, 29))).toBe(true)
  expect(decode(bytes.subarray(sampleStudio().length + 13))).toMatchObject({
    timeline: [0, { sceneInfo: next }],
  })
  const truncated = new Blob([scene(next, 0, 29, Uint8Array.of(99))])
  await expect(verifyCopy(file, truncated, edits)).rejects.toThrow(
    'Saved KKEx plugin boundaries changed',
  )
  const wrong = new Blob([scene(next, 0, 29, spare.with(0, 99))])
  await expect(verifyCopy(file, wrong, edits)).rejects.toThrow('Unexpected Studio change')
  const fresh = snapshot(copy)
  const last = await prepareCopy(fresh, [{ field: 'track/0/key/0', value: 0.19 }])
  expect(
    Buffer.from(await last.copy.arrayBuffer()).equals(
      scene(next.replace('time="1" value="1">', 'time="1" value="0.19">'), 0, 29),
    ),
  ).toBe(true)
})

it.each([
  [xml, 9],
  ['<root><', 0],
] as const)(
  'leaves unavailable Timeline data intact during an independent edit',
  async (text, version) => {
    const source = snapshot(new Blob([scene(text, version)]))
    const file = await inspectFile(source, 'Scene.png')
    expect(file.fields).toHaveLength(11)
    expect(file.sections.at(-1)).toMatch(/preserved only/)
    await expect(prepareCopy(source, [{ field: 'track/0/key/1', value: 0.5 }])).rejects.toThrow(
      'Unknown',
    )
    const { copy } = await prepareCopy(source, [{ field: 'camera/fov', value: 29 }])
    expect(Buffer.from(await copy.arrayBuffer()).equals(scene(text, version, 29))).toBe(true)
  },
)
