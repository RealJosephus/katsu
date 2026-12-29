import { expect, test } from 'vitest'
import { locateResource } from '../../src/assets/resource'
import { unityFileOrigin, type UnityDirectory } from '../../src/assets/unity'
import { assertOrigin, maxWindow, span, subspan } from '../../src/io/source'

function directory(
  entries: readonly (readonly [string, number, number])[],
  token = 'bundle',
  version = 'v1',
): UnityDirectory {
  let offset = 0
  const files = entries.map(([path, flags, size], ordinal) => {
    const record = { ordinal, path, flags, offset, size }
    offset += size
    return record
  })
  const origin = { token, version, size: offset + 256 }
  const blocks = []
  for (let start = 0; start < offset;) {
    const size = Math.min(offset - start, 0xffffffff)
    blocks.push({
      ordinal: blocks.length,
      offset: start,
      size,
      kind: 0,
      flags: 0,
      packed: span(origin, 256 + start, size),
    })
    start += size
  }
  return {
    origin,
    format: 6,
    playerVersion: '5.x.x',
    engineVersion: '5.6.2f1',
    flags: 0x40,
    tableAtEnd: false,
    table: span(origin, 48, 208),
    tableKind: 0,
    dataHash: '0'.repeat(32),
    logicalSize: offset,
    blocks,
    files,
  }
}

const entries = [
  ['CAB-source', 4, 115],
  ['CAB-different.resS', 0, 100],
  ['CAB-source.resS', 0, 220],
] as const
const bundle = directory(entries)
const stream = { path: 'archive:/CAB-source/CAB-different.resS', offset: 25n, size: 75 }

test('an archive path names an independent resource relative to its own logical file', () => {
  const descriptor = span(unityFileOrigin(bundle, 0), 9, 56)
  const { ordinal, range } = locateResource(structuredClone(bundle), 0, {
    ...stream,
    range: descriptor,
  })
  expect(ordinal).toBe(1)
  expect(range).toEqual(span(unityFileOrigin(bundle, 1), 25, 75))
  expect(() => assertOrigin(unityFileOrigin(bundle, 2), range)).toThrow()
})

test('relative paths resolve beside the owner and retain nested directories and spelling', () => {
  const nested = directory([
    ['level/CAB', 4, 64],
    ['level/trees\\leaf.resource', 0, 100],
    ['leaf.resource', 0, 100],
    ['trees/leaf.resource', 0, 100],
  ])
  const locate = (path: string) => locateResource(nested, 0, { ...stream, path }).ordinal
  expect(locate('trees\\leaf.resource')).toBe(1)
  expect(locate('trees/leaf.resource')).toBe(1)
  expect(locate('archive:/level/CAB/trees/leaf.resource')).toBe(3)
  expect(() => locate('leaf.resource')).toThrow(/missing/)
  expect(() => locate('trees/Leaf.resource')).toThrow(/missing/)
  expect(() => locate('archive:/CAB/trees/leaf.resource')).toThrow(/owner/)
})

test('the descriptor, owning file and resource remain bound to one source and version', () => {
  const range = span(unityFileOrigin(bundle, 0), 0, 56)
  const info = { ...stream, range }
  const first = locateResource(bundle, 0, info)
  for (const other of [directory(entries, 'second'), directory(entries, 'bundle', 'v2')]) {
    expect(() => locateResource(other, 0, info)).toThrow(/Source version/)
    const target = locateResource(other, 0, stream)
    expect(() => assertOrigin(first.range, target.range)).toThrow(/Source version/)
  }
  expect(() => locateResource(bundle, 0, { ...info, range: { ...range, offset: 100 } })).toThrow(
    /Truncated/,
  )
  expect(() => locateResource(bundle, 0, { ...info, range: first.range })).toThrow(/Source version/)
})

test('both archive components must be unambiguous including separator aliases', () => {
  const twins = directory([...entries, entries[1]])
  const owners = directory([...entries, entries[0]])
  expect(() => locateResource(twins, 0, stream)).toThrow(/ambiguous.*1 and 3/)
  expect(() => locateResource(owners, 0, stream)).toThrow(/ambiguous.*0 and 3/)
  const aliases = directory([entries[0], ['a/b', 0, 100], ['a\\b', 0, 100]])
  expect(() => locateResource(aliases, 0, { ...stream, path: 'a/b' })).toThrow(/ambiguous/)
})

test('empty paths, wrong owners, self references and unresolved targets cannot select a fallback', () => {
  const resolve = (path: string) => locateResource(bundle, 0, { ...stream, path })
  expect(() => resolve('')).toThrow(/no external resource/)
  expect(() => resolve('archive:/another/CAB-different.resS')).toThrow(/owner/)
  expect(() => resolve('archive:/CAB-source-extra/CAB-different.resS')).toThrow(/owner/)
  expect(() => resolve('archive:/CAB-source/other/CAB-different.resS')).toThrow(/missing/)
  expect(() => resolve('CAB-source')).toThrow(/points to a serialized/)
  expect(() => resolve('CAB-different')).toThrow(/missing/)
  expect(() => locateResource(bundle, 1, stream)).toThrow(/owner is not a serialized/)
  for (const owner of [-1, 0.1, bundle.files.length]) {
    expect(() => locateResource(bundle, owner, stream)).toThrow(/ordinal/)
  }
})

test('absolute and ambiguous paths are never converted into local filenames', () => {
  for (const path of [
    '../x',
    'a/../x',
    './x',
    'a//x',
    '/x',
    '\\\\host\\x',
    'C:\\x',
    'C:x',
    'file:/x',
    'https://x',
    'archive:/CAB-source/',
    'archive:/CAB-source//x',
    'archive:/CAB-source/../x',
    'x\0y',
    'x'.repeat(140000),
  ]) {
    expect(() => locateResource(bundle, 0, { ...stream, path })).toThrow(/path/)
  }
})

test('64-bit offsets retain their high bits and large resources can be addressed in windows', () => {
  const offset = (1n << 32n) + 71n
  const size = maxWindow * 2 + 19
  const large = directory([entries[0], [entries[1][0], 0, Number(offset) + size]])
  const { range } = locateResource(large, 0, { ...stream, offset, size })
  expect(range.offset).toBe(Number(offset))
  expect(range.length).toBe(size)
  const tail = subspan(range, 2 * maxWindow, 19)
  expect(tail.offset).toBe(range.size - 19)
  expect(tail.length).toBe(19)
  expect(() => subspan(range, 2 * maxWindow, 20)).toThrow(/Truncated/)
})

test('invalid fields and spans past EOF never wrap or get clamped', () => {
  const resolve = (offset: bigint, size: number) =>
    locateResource(bundle, 0, { ...stream, offset, size })
  expect(resolve(100n, 0).range.length).toBe(0)
  for (const offset of [-1n, 2n ** 53n, 2n ** 64n - 1n]) {
    expect(() => resolve(offset, 0)).toThrow(/resource offset/)
  }
  for (const size of [-1, 0.1, NaN, Infinity, 2 ** 32]) {
    expect(() => resolve(0n, size)).toThrow(/resource size/)
  }
  expect(() => resolve(101n, 0)).toThrow(/Truncated/)
  expect(() => resolve(99n, 2)).toThrow(/Truncated/)
})
