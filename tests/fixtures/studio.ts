import { samplePreview } from './kk'
import type { StudioItem } from '../../src/formats/studio'
import { rootFolder, type StudioFolder } from '../../src/formats/studio/folder'

// A scene with a folder, a camera object, an independent working view and ten saved views.
export function sampleStudio(): Uint8Array<ArrayBuffer> {
  return sampleStudioWithFolders([])
}

export function sampleStudioWithFolders(
  folders: readonly StudioFolder[],
  item?: StudioItem & { bones?: readonly string[] },
): Uint8Array<ArrayBuffer> {
  const out = [...samplePreview()]
  const bytes = new Uint8Array(4)
  const view = new DataView(bytes.buffer)
  function integers(...values: number[]) {
    for (const n of values) {
      view.setInt32(0, n, true)
      out.push(...bytes)
    }
  }
  function floats(...values: number[]) {
    for (const n of values) {
      view.setFloat32(0, n, true)
      out.push(...bytes)
    }
  }
  function string(value: string) {
    const data = new TextEncoder().encode(value)
    out.push(data.length, ...data)
  }
  function color(rgb: number) {
    string(JSON.stringify({ r: rgb, g: rgb, b: rgb, a: 1 }))
  }
  function transform() {
    floats(0, 0, 0, 0, 0, 0, 1, 1, 1)
  }
  function node(kind: number, key: number, name: string) {
    integers(kind, key)
    transform()
    integers(0)
    out.push(1)
    string(name)
  }
  string('1.0.4.2')
  integers(1 + folders.length, 10)
  node(3, 10, 'Cameras')
  integers(item ? 2 : 1)
  node(5, 11, 'Close-up')
  out.push(0)
  const keys = new Set([10, 11])
  if (item) {
    keys.add(12)
    integers(1, 12)
    transform()
    integers(0)
    out.push(1)
    integers(item.group, item.category, item.number)
    floats(item.speed)
    for (let i = 0; i < 8; i++) color(1)
    function pattern() {
      integers(0)
      string('')
      out.push(0)
      string('{}')
      floats(0)
    }
    for (let i = 0; i < 3; i++) pattern()
    floats(1)
    color(0)
    floats(0)
    color(1)
    floats(0, 0)
    pattern()
    const bones = item.bones ?? []
    out.push(Number(bones.length > 0))
    integers(bones.length)
    for (const [i, name] of bones.entries()) {
      string(name)
      integers(501 + i)
      floats(1, 2, 3, 0, 90, 0, 1, 1, 1)
    }
    out.push(1)
    floats(0.375)
    integers(0)
  }
  for (const folder of folders) {
    if (keys.has(folder.key)) throw new Error('Duplicate Studio object key')
    keys.add(folder.key)
    for (const byte of rootFolder(folder)) out.push(byte)
  }

  integers(-1)
  transform()
  integers(0)
  out.push(1)
  integers(0)
  floats(0)
  out.push(1)
  color(0.7)
  floats(0.1)
  out.push(1)
  floats(0.4, 0.8, 0.6)
  out.push(0)
  floats(0.95, 0.6)
  out.push(0, 0)
  color(0.8)
  floats(1, 0)
  out.push(0)
  color(0.5)
  color(1)
  integers(-1)
  out.push(1, 0, 0)
  floats(0)
  color(0.5)
  floats(1)
  integers(0)
  floats(0)

  for (let i = 0; i <= 10; i++) {
    integers(2)
    floats(0, 1, 0, 0, i * 12, 0, 0, 0, -4, i === 0 ? 23 : 30 + i)
  }
  for (let i = 0; i < 2; i++) {
    color(1)
    floats(1, 0, 0)
    out.push(1)
  }
  integers(1)
  for (let i = 0; i < 2; i++) {
    integers(0, 0)
    out.push(0)
  }
  integers(0)
  string('')
  out.push(0)
  string('')
  string('')
  string('\u3010KStudio\u3011')
  return Uint8Array.from(out)
}
