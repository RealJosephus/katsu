import type { ByteSource } from '../io/source'
import { readSerializedFile, type SerializedObject } from './serialized'

export interface MakerCaption {
  readonly path: string
  readonly text: string
}

// TextMeshProUGUI in the tree-free 5.6.2f1 Windows scene. Check both the
// serialized type and the external MonoScript reference before reading m_text.
const textId = 'cc1e0703e27a1b1ca1bb1901b066d6ae'
const textHash = 'cdb4459900f4743ae0e8ca5a2c3a821a'
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function word(data: DataView, offset: number) {
  return data.getUint32(offset, true)
}

function local(data: DataView, offset: number) {
  if (word(data, offset)) throw new Error('External Maker hierarchy reference')
  return data.getBigInt64(offset + 4, true)
}

function text(data: DataView, at: number, fixed: number) {
  const size = word(data, at)
  if (size > 4096 || fixed + Math.ceil(size / 4) * 4 !== data.byteLength)
    throw new Error('Invalid Maker string layout')
  const value = utf8.decode(new Uint8Array(data.buffer, data.byteOffset + at + 4, size))
  if (value.includes('\0')) throw new Error('Invalid Maker text')
  return value
}

/** Read the scene's captions in transform sibling order. Repeated names,
 * including entire slider subtrees, are significant within each panel. */
export async function readMakerCaptions(
  source: ByteSource,
  signal?: AbortSignal,
): Promise<readonly MakerCaption[]> {
  if (source.size > 16 * 1024 * 1024) throw new RangeError('Oversized Maker scene')
  const file = await readSerializedFile(source, signal)
  if (
    file.unityVersion !== '5.6.2f1' ||
    file.hasTypeTree ||
    !file.littleEndian ||
    file.targetPlatform !== 19
  )
    throw new Error('Unsupported Maker scene layout')
  const types = file.types.filter((type) => type.scriptId === textId)
  const type = types[0]
  const script = type && file.scripts[type.scriptTypeIndex]
  if (
    types.length !== 1 ||
    type?.typeHash !== textHash ||
    !script ||
    !script.pathId ||
    file.externals[script.fileIndex - 1]?.path !== 'globalgamemanagers.assets'
  )
    throw new Error('Missing or ambiguous Maker text type')

  const bytes = await source.read(file.data.offset, file.data.length, signal)
  signal?.throwIfAborted()
  function record(id: bigint) {
    const item = file.objects.get(id)
    if (!item) throw new Error('Missing Maker scene object')
    return item
  }
  function view({ range }: SerializedObject) {
    return new DataView(
      bytes.buffer,
      bytes.byteOffset + range.offset - file.data.offset,
      range.length,
    )
  }
  function node(transform: SerializedObject) {
    const data = view(transform)
    const count = word(data, 52)
    const base = transform.classId === 4 ? 68 : 108
    if (
      (transform.classId !== 4 && transform.classId !== 224) ||
      count > 1024 ||
      data.byteLength !== base + count * 12
    )
      throw new Error('Invalid Maker transform')
    const owner = record(local(data, 0))
    const object = view(owner)
    const parts = word(object, 0)
    if (owner.classId !== 1 || !parts || parts > 64 || local(object, 4) !== transform.pathId)
      throw new Error('Invalid Maker component owner')
    const name = text(object, 8 + parts * 12, 15 + parts * 12)
    if (!name || name.includes('/')) throw new Error('Invalid Maker object name')
    return {
      name,
      owner,
      object,
      parts,
      data,
      count,
      id: transform.pathId,
      parent: local(data, 56 + count * 12),
    }
  }
  type Node = ReturnType<typeof node>
  const roots: Node[] = []
  for (const transform of file.objects.values()) {
    if (transform.classId !== 4) continue
    const candidate = node(transform)
    if (!candidate.parent && candidate.name === 'CustomScene') roots.push(candidate)
  }
  if (roots.length !== 1) throw new Error('Missing or ambiguous Maker scene root')
  const seen = new Set([roots[0]!.id])
  function children(parent: Node) {
    return Array.from({ length: parent.count }, (_, i) => {
      const id = local(parent.data, 56 + i * 12)
      if (seen.has(id)) throw new Error('Repeated Maker transform')
      seen.add(id)
      const child = node(record(id))
      if (child.parent !== parent.id) throw new Error('Mismatched Maker transform parent')
      return child
    })
  }
  function child(nodes: readonly Node[], name: string) {
    const match = nodes.filter((entry) => entry.name === name)
    if (match.length !== 1) throw new Error('Missing or ambiguous Maker panel: ' + name)
    return match[0]!
  }
  const captions: MakerCaption[] = []
  function collect(entry: Node, path: string, depth: number) {
    if (depth > 48 || path.length > 1024 || captions.length > 8192)
      throw new RangeError('Excessive Maker interface hierarchy')
    let found = false
    for (let i = 1; i < entry.parts; i++) {
      const component = record(local(entry.object, 4 + 12 * i))
      if (file.types[component.typeIndex] !== type) continue
      const data = view(component)
      if (
        found ||
        local(data, 0) !== entry.owner.pathId ||
        word(data, 16) !== script!.fileIndex ||
        data.getBigInt64(20, true) !== script!.pathId ||
        word(data, 28) !== 0 ||
        word(data, 64) !== 0 ||
        word(data, 68) !== 123
      )
        throw new Error('Invalid Maker text component')
      found = true
      captions.push({ path, text: text(data, 196, 756) })
    }
    for (const item of children(entry)) collect(item, path + '/' + item.name, depth + 1)
  }

  const root = child(children(roots[0]!), 'CustomRoot')
  const front = children(child(children(root), 'FrontUIGroup'))
  const tree = child(children(child(front, 'CustomUIGroup')), 'CvsMenuTree')
  const panels = children(tree)
  for (const name of ['00_FaceTop', '01_BodyTop']) collect(child(panels, name), name, 0)
  collect(child(front, 'CvsDraw'), 'CvsDraw', 0)
  return captions
}
