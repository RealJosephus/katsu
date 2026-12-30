import { readStudio } from '../../src/formats/studio'
import { rootFolder } from '../../src/formats/studio/folder'
import { memorySource } from '../../src/io/source'
import { sampleStudio } from './studio'

export async function folderRouteScene() {
  const raw = await routeScene('1.0.4.2')
  const { roots } = await readStudio(memorySource(raw))
  const folder = Buffer.from(rootFolder({ key: 9, name: 'Carrier' }))
  folder.writeInt32LE(1, folder.length - 4)
  // Only top-level records have a separate dictionary key.
  return Buffer.concat([raw.subarray(0, roots.offset), folder, raw.subarray(roots.offset + 4)])
}

export async function routeScene(version: string, count = 2, color = '{"a":0.5,"b":1.5,"r":0.3}') {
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
