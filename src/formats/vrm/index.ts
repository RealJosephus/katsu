import { check, packGlb, parseGlb, record, type Glb } from '../glb'
import { Metadata } from '../glbMetadata'
import { readAvatar } from './avatar'

const encoder = new TextEncoder()

function title(glb: Glb) {
  const avatar = readAvatar(glb.root)
  const legacy = avatar.version === '0.x'
  const extension = legacy ? 'VRM' : 'VRMC_vrm'
  const field = legacy ? 'title' : 'name'
  const extensions = record(glb.root.extensions, 'extensions')
  const owner = record(record(extensions[extension], extension).meta, 'meta')
  const tokens = new Metadata(glb.json, glb.root)
  const range = Object.hasOwn(owner, field) ? tokens.location(owner, field) : null
  return { avatar, range }
}

export function inspectAvatar(glb: Glb) {
  const { avatar, range } = title(glb)
  const fields = range
    ? [
        {
          id: 'name',
          label: avatar.version === '0.x' ? 'Avatar title' : 'Avatar name',
          value: avatar.name,
          allowEmpty: avatar.version === '0.x',
          offset: 20 + encoder.encode(glb.json.slice(0, range.start)).length,
        },
      ]
    : []
  return { avatar, fields }
}

export function validName(name: unknown, legacy: boolean): string {
  check(typeof name === 'string' && (legacy || name.length), 'Enter an avatar name')
  check(!/[\ud800-\udfff]/u.test(name), 'Invalid Unicode in avatar name')
  return name
}

// A GLB JSON chunk can have up to three final spaces for four-byte alignment.
function unpad(json: string) {
  let end = json.length
  while (end && json[end - 1] === ' ') end--
  return json.slice(0, json.length - ((json.length - end) % 4))
}

export function renameAvatar(bytes: Uint8Array, name: string) {
  const glb = parseGlb(bytes)
  const { avatar, range } = title(glb)
  validName(name, avatar.version === '0.x')
  if (name === avatar.name) return new Uint8Array(bytes)
  check(range, 'Missing avatar title')
  const json =
    glb.json.slice(0, range.start) + JSON.stringify(name) + unpad(glb.json.slice(range.end))
  return packGlb(json, glb.binary, glb.tail)
}

function unchanged(original: Uint8Array, copy: Uint8Array, label: string) {
  check(original.length === copy.length, 'Changed length of ' + label)
  for (let i = 0; i < original.length; i++)
    if (original[i] !== copy[i]) throw new Error('VRM: changed ' + label + ' at byte ' + i)
}

/** Independently locate the title in both files and compare the entire surrounding data. */
export function verifyAvatar(before: Uint8Array, after: Uint8Array, name: string) {
  const source = parseGlb(before)
  const a = title(source)
  validName(name, a.avatar.version === '0.x')
  const copy = parseGlb(after)
  const b = title(copy)
  check(
    b.avatar.name === name && b.avatar.specVersion === a.avatar.specVersion,
    'Incorrect VRM name or generation',
  )
  if (name === a.avatar.name) return unchanged(before, after, 'unmodified file')
  check(a.range && b.range, 'Missing avatar title')
  const suffix = unpad(source.json.slice(a.range.end))
  const size =
    encoder.encode(copy.json.slice(0, b.range.end)).length + encoder.encode(suffix).length
  const padding = ' '.repeat((4 - (size % 4)) % 4)
  check(
    source.json.slice(0, a.range.start) === copy.json.slice(0, b.range.start) &&
      copy.json.slice(b.range.end) === suffix + padding &&
      copy.json.slice(b.range.start, b.range.end) === JSON.stringify(name),
    'Unexpected VRM metadata change',
  )
  unchanged(source.binary, copy.binary, 'BIN')
  unchanged(source.tail, copy.tail, 'trailing chunks')
}
