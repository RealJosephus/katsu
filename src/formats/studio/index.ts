import { span, type ByteSource, type Span } from '../../io/source'
import { readCardEnvelope } from '../kk'
import { PackedReader } from '../kk/pack'
import { pngEnd, studioVersions } from '../kk/png'
import { SceneReader } from './reader'
import { indexRoute, type StudioRouteIndex } from './routes'
import type { ControlIndex, ItemControlIndex } from './controls'

interface StudioField {
  readonly id: string
  readonly label: string
  readonly value: number
  readonly offset: number
  readonly encoding: 'f32le' | 'f32be' | 'bool'
  readonly unit: 'degrees' | 'weight' | 'flag'
}

export type StudioVector = readonly [number, number, number]

export interface StudioItem {
  readonly group: number
  readonly category: number
  readonly number: number
  readonly speed: number
}

export interface StudioObject {
  readonly key: number
  readonly kind: number
  readonly parent: number | null
  readonly attachment: number | null
  readonly name: string | null
  readonly position: StudioVector
  readonly rotation: StudioVector
  readonly scale: StudioVector
  readonly visible: boolean
  readonly treeState: number
  /** Type tag through the end of this subtree, excluding the root's dictionary key. */
  readonly range: Span
}

export interface StudioScene {
  readonly version: string
  readonly rootCount: number
  readonly objectCount: number
  readonly characterCount: number
  readonly controlIndex: ReadonlyMap<number, ControlIndex>
  readonly itemIndex: ReadonlyMap<number, StudioItem>
  readonly itemControlIndex: ReadonlyMap<number, ItemControlIndex>
  readonly routeIndex: ReadonlyMap<number, StudioRouteIndex>
  readonly sidecars: readonly Span[]
  readonly fields: readonly StudioField[]
  /** Preorder traversal with the native child order preserved. */
  readonly objects: readonly StudioObject[]
  readonly nextKey: number
  /** Complete root entries, starting immediately after the root count. */
  readonly roots: Span
  /** The scene KKEx v3 payload, excluding the 13-byte header. */
  readonly extension: Span | null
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

async function item(r: SceneReader, version: string, key: number) {
  const entry = {
    group: await r.int(),
    category: await r.int(),
    number: await r.int(),
    speed: await r.float(),
  }
  for (let i = 0; i < 8; i++) await r.vector(true)
  for (let i = 0; i < 3; i++) await pattern(r)
  r.skip(4)
  await r.vector() // Outline
  r.skip(4)
  await r.vector() // Emission
  r.skip(8)
  await pattern(r) // Panel
  const enabled = await r.flags()
  const start = r.offset
  const count = await r.count(1 + targetBytes)
  for (let n = count; n > 0; n--) {
    await r.string()
    await r.target()
  }
  const bones = span(r.source, start, r.offset - start)
  const dynamic = version === '1.0.0' ? null : await r.flags()
  const normalizedTime = await r.float()
  return { entry, controls: { key, enabled, count, bones, dynamic, normalizedTime } }
}

async function expressionFields(
  r: SceneReader,
  key: number,
  status: Span & { formatVersion: string },
): Promise<StudioField[]> {
  if (status.formatVersion !== '0.0.0') return []
  if (status.length > 4 * 1024 * 1024) r.fail('Character status exceeds the editing limit')
  const data = await r.source.read(status.offset, status.length, r.signal)
  const reader = new PackedReader(data, status.offset)
  let version: string | undefined
  let eyes: StudioField | undefined
  let blink: StudioField | undefined
  reader.map((name) => {
    if (name === 'version') version = reader.string()
    else if (name === 'eyesOpenMax') {
      eyes = {
        id: 'character/' + key + '/eyes',
        label: 'Character ' + key + ' · Eye opening',
        value: reader.float(),
        offset: reader.offset - 4,
        encoding: 'f32be',
        unit: 'weight',
      }
    } else if (name === 'eyesBlink') {
      blink = {
        id: 'character/' + key + '/blink',
        label: 'Character ' + key + ' · Blink',
        value: Number(reader.boolean()),
        offset: reader.offset - 1,
        encoding: 'bool',
        unit: 'flag',
      }
    } else reader.skip()
  })
  reader.finish()
  if (version !== '0.0.0') return []
  return [eyes, blink].filter((f): f is StudioField => f !== undefined)
}

async function pose(r: SceneReader, key: number, fields: StudioField[]) {
  const start = r.offset
  r.skip(6 * 4 + 4 + 5) // Kinematics, motion selection, hands and appearance
  // The scene object owns the opening. The embedded card's mouthOpenMax is separate.
  const offset = r.offset
  fields.push({
    id: 'character/' + key + '/mouth',
    label: 'Character ' + key + ' · Mouth opening',
    value: await r.float(),
    offset,
    encoding: 'f32le',
    unit: 'weight',
  })
  await r.flags()
  await r.target() // Look-at target
  await r.flags(6 + 8 + 8) // IK, FK, expression switches
  r.skip(8)
  const settings = span(r.source, start, r.offset - start)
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
  return settings
}

async function objects(r: SceneReader, version: string) {
  const keys = new Set<number>()
  const sidecars: Span[] = []
  const characters: StudioField[][] = []
  const controlIndex = new Map<number, ControlIndex>()
  const itemIndex = new Map<number, StudioItem>()
  const itemControlIndex = new Map<number, ItemControlIndex>()
  const routeIndex = new Map<number, StudioRouteIndex>()
  const objects: StudioObject[] = []

  let budget = 100000
  async function reserve(minimumBytes: number) {
    const count = await r.count(minimumBytes)
    if (count > budget) r.fail('Object tree exceeds traversal limits')
    budget -= count
    return count
  }

  async function children(parent: number, attachment: number | null = null) {
    return { parent, attachment, remaining: await reserve(49) }
  }

  // Suspend this record at each child list. Actor settings and route controls
  // follow their descendants, and each object's range includes the entire subtree.
  async function* object(parent: number | null, attachment: number | null, root?: number) {
    const start = r.offset
    const kind = await r.int()
    const key = await r.key()
    if (keys.has(key) || (root !== undefined && key !== root)) r.fail('Invalid object key ' + key)
    keys.add(key)
    const node = {
      kind,
      key,
      parent,
      attachment,
      position: await r.coordinates(),
      rotation: await r.coordinates(),
      scale: await r.coordinates(),
      treeState: await r.int(),
      visible: await r.flags(),
      name: kind === 3 || kind === 4 || kind === 5 ? await r.string() : null,
      range: span(r.source, start, 0),
    }
    objects.push(node)
    switch (kind) {
      case 0: {
        const savedSex = await r.int()
        const { data, edition, blocks } = await readCardEnvelope(r.source, r.offset, r.signal)
        if (edition === 'KKS') r.fail('Unexpected character edition')
        const fields = await expressionFields(
          r,
          key,
          blocks.find((b) => b.name === 'Status')!,
        )
        characters.push(fields)
        r.skip(data.offset + data.length - r.offset)
        if (await r.hasExtension()) {
          const at = r.offset
          await r.extension(2)
          sidecars.push(span(r.source, at, r.offset - at))
        }
        const controlStart = r.offset
        for (let group = 0; group < 2; group++) {
          for (let n = await r.count(boneRecord); n > 0; n--) {
            r.skip(4) // Bone or IK dictionary index
            await r.target()
          }
        }
        const controls = span(r.source, controlStart, r.offset - controlStart)
        for (let n = await r.count(8); n > 0; n--) yield await children(key, await r.int())
        const settings = await pose(r, key, fields)
        const parameter = blocks.find((b) => b.name === 'Parameter')!
        controlIndex.set(key, { key, controls, settings, savedSex, parameter })
        break
      }
      case 1: {
        const { entry, controls } = await item(r, version, key)
        itemIndex.set(key, entry)
        itemControlIndex.set(key, controls)
        yield await children(key)
        break
      }
      case 2: // Light
        r.skip(4 + 16 + 12)
        await r.flags(3)
        break
      case 3: // Folder
        yield await children(key)
        break
      case 4: // Route
        yield await children(key)
        routeIndex.set(key, await indexRoute(r, key, version))
        break
      case 5: // Camera object, independent of the working camera and slots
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
    node.range = span(r.source, start, r.offset - start)
  }

  const rootCount = await reserve(53)
  const start = r.offset
  const stack: {
    record: ReturnType<typeof object>
    list?: Awaited<ReturnType<typeof children>>
  }[] = []
  for (let i = 0; i < rootCount; i++) {
    stack.push({ record: object(null, null, await r.int()) })
    while (stack.length) {
      const current = stack[stack.length - 1]!
      const list = current.list
      if (list && list.remaining > 0) {
        list.remaining--
        stack.push({ record: object(list.parent, list.attachment) })
      } else {
        const next = await current.record.next()
        if (next.done) stack.pop()
        else current.list = next.value
      }
    }
  }
  return {
    rootCount,
    objectCount: keys.size,
    characterCount: characters.length,
    controlIndex,
    itemIndex,
    itemControlIndex,
    routeIndex,
    sidecars,
    characters,
    objects,
    roots: span(r.source, start, r.offset - start),
    nextKey: r.nextKey,
  }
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
  const extension = r.remaining ? await r.extension(3) : null
  if (r.remaining) r.fail('Unexpected trailing data')
  return extension
}

export async function readStudio(
  source: ByteSource,
  signal?: AbortSignal,
  onKey?: (key: number) => void,
): Promise<StudioScene> {
  const r = new SceneReader(source, await pngEnd(source, signal), signal, onKey)
  const version = await r.string(7)
  if (!studioVersions.has(version)) r.fail('Unsupported Studio version ' + version)
  const { characters, ...summary } = await objects(r, version)
  await environment(r)
  const fields: StudioField[] = []
  for (let i = 0; i <= 10; i++) {
    if ((await r.int()) !== 2) r.fail('Unsupported camera layout')
    r.skip(36) // Position, rotation and distance vector
    const offset = r.offset
    fields.push({
      id: i ? 'slot/' + i + '/fov' : 'camera/fov',
      label: i ? 'Slot ' + i + ' FOV' : 'Camera FOV',
      value: await r.float(),
      offset,
      encoding: 'f32le',
      unit: 'degrees',
    })
  }
  const extension = await finish(r)
  signal?.throwIfAborted()
  return { version, ...summary, extension, fields: fields.concat(characters.flat()) }
}
