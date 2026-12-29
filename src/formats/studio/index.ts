import { span, type ByteSource, type Span } from '../../io/source'
import { readCardEnvelope } from '../kk'
import { pngEnd, studioVersions } from '../kk/png'
import { SceneReader } from './reader'

interface CameraField {
  readonly id: string
  readonly label: string
  readonly value: number
  readonly offset: number
}

export interface StudioScene {
  readonly version: string
  readonly rootCount: number
  readonly objectCount: number
  readonly characterCount: number
  readonly sidecars: readonly Span[]
  readonly fields: readonly CameraField[]
}

const transformBytes = 9 * 4
const targetBytes = 4 + transformBytes
const boneRecord = 4 + targetBytes

async function pattern(r: SceneReader) {
  r.skip(4)
  await r.string()
  await r.flags()
  await r.vector()
  r.skip(4)
}

async function item(r: SceneReader, version: string) {
  r.skip(16) // Group, category, item ID and playback speed
  for (let i = 0; i < 8; i++) await r.vector(true)
  for (let i = 0; i < 3; i++) await pattern(r)
  r.skip(4)
  await r.vector() // Outline
  r.skip(4)
  await r.vector() // Emission
  r.skip(8)
  await pattern(r) // Panel
  await r.flags()
  for (let n = await r.count(1 + targetBytes); n > 0; n--) {
    await r.string()
    r.skip(targetBytes)
  }
  if (version !== '1.0.0') await r.flags() // Dynamic bone
  r.skip(4)
}

async function pose(r: SceneReader) {
  r.skip(6 * 4 + 4 + 5) // Kinematics, motion selection, hands and appearance
  r.skip(4) // Mouth opening
  await r.flags()
  r.skip(targetBytes) // Look-at target
  await r.flags(6 + 8 + 8) // IK, FK, expression switches
  r.skip(8)
  await r.flags(2)
  await r.records(12) // Voice list
  r.skip(4)
  await r.flags()
  r.skip(4)
  await r.flags()
  await r.vector()
  r.skip(8)
  await r.records(1) // Neck state
  await r.records(1) // Eye state
  r.skip(4)
  await r.records(8) // Accessory groups
  await r.records(8) // Accessory numbers
}

async function objects(r: SceneReader, version: string) {
  const keys = new Set<number>()
  const sidecars: Span[] = []
  let characterCount = 0

  async function children(depth: number) {
    for (let n = await r.count(49); n > 0; n--) await object(depth + 1)
  }

  async function object(depth: number, root?: number): Promise<void> {
    if (depth > 128 || keys.size >= 100000) r.fail('Object tree exceeds traversal limits')
    const kind = await r.int()
    const key = await r.int()
    if (keys.has(key) || (root !== undefined && key !== root)) r.fail('Invalid object key ' + key)
    keys.add(key)
    r.skip(transformBytes + 4)
    await r.flags()
    switch (kind) {
      case 0: {
        characterCount++
        r.skip(4)
        const { data, edition } = await readCardEnvelope(r.source, r.offset, r.signal)
        if (edition === 'KKS') r.fail('Unexpected character edition')
        r.skip(data.offset + data.length - r.offset)
        if (await r.hasExtension()) {
          const at = r.offset
          await r.extension(2)
          sidecars.push(span(r.source, at, r.offset - at))
        }
        await r.records(boneRecord)
        await r.records(boneRecord)
        for (let n = await r.count(8); n > 0; n--) {
          r.skip(4)
          await children(depth)
        }
        await pose(r)
        break
      }
      case 1:
        await item(r, version)
        await children(depth)
        break
      case 2: // Light
        r.skip(4 + 16 + 12)
        await r.flags(3)
        break
      case 3: // Folder
        await r.string()
        await children(depth)
        break
      case 4: {
        // Route
        await r.string()
        await children(depth)
        const point = targetBytes + 8
        const options = version === '1.0.4.2' ? 4 + targetBytes + 2 : version === '1.0.3' ? 1 : 0
        await r.records(point + options)
        if (version !== '1.0.0') await r.flags(3)
        if (version === '1.0.4.2') {
          r.skip(4)
          await r.vector()
        }
        break
      }
      case 5: // Camera object, independent of the working camera and slots
        await r.string()
        await r.flags()
        break
      case 7: // Text
        r.skip(4)
        await r.vector()
        await r.vector()
        r.skip(4)
        await r.records(1)
        break
      default:
        r.fail('Unsupported object type ' + kind)
    }
  }

  const rootCount = await r.count(53)
  for (let i = 0; i < rootCount; i++) await object(0, await r.int())
  return { rootCount, objectCount: keys.size, characterCount, sidecars }
}

async function environment(r: SceneReader) {
  r.skip(4 + transformBytes + 4)
  await r.flags() // Map
  r.skip(8)
  await r.flags() // Ambient occlusion
  await r.vector()
  r.skip(4)
  await r.flags() // Bloom
  r.skip(12)
  await r.flags() // Depth of field
  r.skip(8)
  await r.flags(2) // Vignette, fog
  await r.vector()
  r.skip(8)
  await r.flags() // Sun shafts
  await r.vector()
  await r.vector()
  r.skip(4)
  await r.flags(3) // Shadows
  r.skip(4)
  await r.vector()
  r.skip(12)
}

async function finish(r: SceneReader) {
  for (let i = 0; i < 2; i++) {
    // Character and map lights
    await r.vector()
    r.skip(12)
    await r.flags()
  }
  r.skip(4)
  for (let i = 0; i < 2; i++) {
    // Music and ambient sound
    r.skip(8)
    await r.flags()
  }
  r.skip(4)
  await r.string()
  await r.flags()
  await r.string() // Background
  await r.string() // Frame
  if ((await r.string(32)) !== '\u3010KStudio\u3011') r.fail('Missing scene terminator')
  if (r.remaining) await r.extension(3)
  if (r.remaining) r.fail('Unexpected trailing data')
}

export async function readStudio(source: ByteSource, signal?: AbortSignal): Promise<StudioScene> {
  const r = new SceneReader(source, await pngEnd(source, signal), signal)
  const version = await r.string(7)
  if (!studioVersions.has(version)) r.fail('Unsupported Studio version ' + version)
  const summary = await objects(r, version)
  await environment(r)
  const fields: CameraField[] = []
  for (let i = 0; i <= 10; i++) {
    if ((await r.int()) !== 2) r.fail('Unsupported camera layout')
    r.skip(36) // Position, rotation and distance vector
    const offset = r.offset
    fields.push({
      id: i ? 'slot/' + i + '/fov' : 'camera/fov',
      label: i ? 'Slot ' + i + ' FOV' : 'Camera FOV',
      value: await r.float(),
      offset,
    })
  }
  await finish(r)
  signal?.throwIfAborted()
  return { version, ...summary, fields }
}
