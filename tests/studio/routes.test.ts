import { expect, it } from 'vitest'
import { readSceneAnimation } from '../../src/document/scene'
import { readStudio } from '../../src/formats/studio'
import { readRouteControls } from '../../src/formats/studio/routes'
import { memorySource } from '../../src/io/source'
import { sampleStudio } from '../fixtures/studio'

async function routeScene(version: string, count = 2, color = '{"a":0.5,"b":1.5,"r":0.3}') {
  // Reuse the folder's native child list, including its camera.
  const scene = sampleStudio()
  const original = await readStudio(memorySource(scene))
  const { offset, length } = original.roots
  const root = Buffer.from(scene.subarray(offset, offset + length))
  root.writeInt32LE(4, 4)
  const data: number[] = []
  function int(value: number) {
    const bytes = Buffer.alloc(4)
    bytes.writeInt32LE(value)
    data.push(...bytes)
  }
  function float(value: number) {
    const bytes = Buffer.alloc(4)
    bytes.writeFloatLE(value)
    data.push(...bytes)
  }
  function target(key: number, x: number) {
    int(key)
    for (const n of [x, 2, 3, 0, 90, 0, 2, 1, 0.5]) float(n)
  }
  int(count)
  for (let i = 0; i < count; i++) {
    target(101 + i, -i - 1)
    float(i + 0.25)
    int(31 - i)
    if (version === '1.0.3') data.push(i ? 0x80 : 1)
    if (version === '1.0.4.2') {
      int(i % 2)
      target(901 + i, 5 + i)
      data.push(i % 2, 1)
    }
  }
  if (version !== '1.0.0') data.push(1, 0, 0)
  if (version === '1.0.4.2') {
    int(2)
    data.push(color.length, ...Buffer.from(color))
  }
  return Buffer.concat([
    scene.subarray(0, offset - 4 - 1 - original.version.length),
    Buffer.from([version.length]),
    Buffer.from(version),
    scene.subarray(offset - 4, offset),
    root,
    Buffer.from(data),
    scene.subarray(offset + length),
  ])
}

it.each([
  ['1.0.0', 48, 103],
  ['1.0.3', 49, 103],
  ['1.0.4.2', 94, 903],
] as const)(
  'reads %s route controls after children and reserves hidden keys',
  async (version, stride, nextKey) => {
    const file = memorySource(await routeScene(version))
    const scene = await readStudio(file)
    expect(scene.objects.map((o) => [o.kind, o.key, o.parent])).toEqual([
      [4, 10, null],
      [5, 11, 10],
    ])
    expect(scene.nextKey).toBe(nextKey)
    const { routeIndex } = await readSceneAnimation(file)
    const index = routeIndex.get(10)!
    expect(index).toEqual(scene.routeIndex.get(10))
    const current = version === '1.0.4.2'
    expect(index).toMatchObject({
      version,
      key: 10,
      count: 2,
      active: version !== '1.0.0',
      loop: version === '1.0.0',
      visibleLine: version === '1.0.0',
      orient: current ? 2 : 0,
      color: current ? [Math.fround(0.3), 0, 1.5, 0.5] : [0, 0, 1, 1],
    })
    const { pointData } = index
    expect(pointData.length).toBe(4 + stride * 2)
    const calls: [number, number][] = []
    const { points } = await readRouteControls(
      {
        ...file,
        read(offset, length, signal) {
          calls.push([offset, length])
          return file.read(offset, length, signal)
        },
      },
      index,
    )
    expect(calls).toEqual([[pointData.offset, pointData.length]])
    expect(points.map((p) => p.legacyByte)).toEqual(version === '1.0.3' ? [1, 128] : [null, null])
    expect(points[0]!.link).toBe(current)
    expect(points[0]!.aid?.initialized).toBe(current ? false : undefined)
    expect(points[1]).toMatchObject({
      key: 102,
      position: [-2, 2, 3],
      rotation: [0, 90, 0],
      scale: [2, 1, 0.5],
      speed: 1.25,
      easeType: 30,
      connection: current ? 1 : 0,
      link: current,
      range: { offset: pointData.offset + 4 + stride, length: stride },
      aid: current
        ? {
            key: 902,
            position: [6, 2, 3],
            rotation: [0, 90, 0],
            scale: [2, 1, 0.5],
            initialized: true,
          }
        : null,
    })
  },
)

it('bounds paged point reads, checks the entire span and rejects stale or cancelled input', async () => {
  const file = memorySource(await routeScene('1.0.4.2', 350))
  const index = (await readStudio(file)).routeIndex.get(10)!
  const { pointData } = index
  const calls: [number, number][] = []
  const controls = await readRouteControls(
    {
      ...file,
      read(offset, length, signal) {
        calls.push([offset, length])
        return file.read(offset, length, signal)
      },
    },
    index,
  )
  expect(controls.points.at(-1)?.aid?.key).toBe(1250)
  expect(calls.length).toBeGreaterThan(1)
  for (const [offset, length] of calls) {
    expect(offset).toBeGreaterThanOrEqual(pointData.offset)
    expect(offset + length).toBeLessThanOrEqual(pointData.offset + pointData.length)
  }
  await expect(readRouteControls({ ...file, version: 'edited' }, index)).rejects.toThrow(
    'Source version',
  )
  await expect(readRouteControls(file, { ...index, count: 349 })).rejects.toThrow('point count')
  await expect(
    readRouteControls(file, {
      ...index,
      pointData: { ...pointData, length: pointData.length + 1 },
    }),
  ).rejects.toThrow('point count')
  await expect(
    readRouteControls(file, index, AbortSignal.abort(new Error('Stopped'))),
  ).rejects.toThrow('Stopped')
})

it('checks structural flags and color while indexing and point scalars on demand', async () => {
  const data = await routeScene('1.0.4.2')
  const { pointData } = (await readStudio(memorySource(data))).routeIndex.get(10)!
  for (const offset of [4, 40, 56]) {
    const bad = Buffer.from(data)
    bad.writeFloatLE(NaN, pointData.offset + 4 + offset)
    const source = memorySource(bad)
    const index = (await readStudio(source)).routeIndex.get(10)!
    await expect(readRouteControls(source, index)).rejects.toThrow('floating point')
  }
  for (const offset of [-2, -1, 0, 1, 2]) {
    const bad = Buffer.from(data)
    bad[pointData.offset + pointData.length + offset] = 2
    await expect(readStudio(memorySource(bad))).rejects.toThrow('flag')
  }
  for (const color of ['{"a":1e50}', '{"g":"1"}']) {
    await expect(readStudio(memorySource(await routeScene('1.0.4.2', 0, color)))).rejects.toThrow(
      'color',
    )
  }
})
