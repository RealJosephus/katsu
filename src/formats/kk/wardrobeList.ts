const strict = new TextDecoder('utf-8', { fatal: true })
const utf8 = new TextDecoder()
const little = new TextDecoder('utf-16le', { fatal: true })
const big = new TextDecoder('utf-16be', { fatal: true })

// This Mono reader replaces each byte in a truncated UTF-8 sequence. A web
// decoder would replace the whole incomplete prefix with a single character.
function decode(bytes: Uint8Array) {
  if (bytes[0] === 255 && bytes[1] === 254)
    return { text: little.decode(bytes), encoding: 'utf-16le' as const }
  if (bytes[0] === 254 && bytes[1] === 255)
    return { text: big.decode(bytes), encoding: 'utf-16be' as const }
  try {
    return { text: strict.decode(bytes), encoding: 'utf-8' as const }
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    const copy = new Uint8Array(bytes)
    for (let i = 0; i < bytes.length; i++) {
      const first = bytes[i]!
      if (first < 0xe0 || first > 0xf4) continue
      const end = i + (first < 0xf0 ? 3 : 4)
      for (let j = i + 1; j < end; j++) {
        if (j >= bytes.length || (bytes[j]! & 0xc0) !== 0x80) {
          copy[i] = 0xff
          break
        }
      }
    }
    return { text: utf8.decode(copy), encoding: 'utf-8-replaced' as const }
  }
}

export function wardrobeCategory(id: number) {
  return (
    (id >= 105 && id <= 112) ||
    (id >= 121 && id <= 130) ||
    (id >= 200 && id <= 202) ||
    (id >= 210 && id <= 212) ||
    id === 430 ||
    id === 431
  )
}

function integer(raw: string, field: string) {
  const value = raw.trim()
  const n = Number(value)
  if (!/^\+?\d+$/.test(value) || n > 0x7fffffff) throw new Error('Invalid character list ' + field)
  return n
}

/** Sideloader splits physical lines without CSV quote processing. The first
 * three lines use only the first cell. Keep even unnamed and repeated columns. */
export function readWardrobeList(bytes: Uint8Array) {
  if (bytes.byteLength > 8 * 1024 * 1024) throw new RangeError('Oversized character list')
  const { text, encoding } = decode(bytes)
  let start = 0
  function next() {
    if (start >= text.length) throw new Error('Truncated character list header')
    let end = start
    while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++
    if (end - start > 65536) throw new RangeError('Oversized character list line')
    const line = text.slice(start, end).trim()
    start = end + (text[end] === '\r' && text[end + 1] === '\n' ? 2 : 1)
    return line
  }
  const first = () => next().split(',', 1)[0]!.trim()
  const category = integer(first(), 'category')
  if (!wardrobeCategory(category)) return
  const distribution = integer(first(), 'distribution')
  const location = first()
  const columns = next().split(',')
  if (columns.length > 1024 || columns[0] !== 'ID' || columns.lastIndexOf('ID') !== 0)
    throw new Error('Invalid character list columns')
  const rows = []
  let cells = columns.length
  for (let line = 5; start < text.length; line++) {
    const raw = next()
    if (!raw.includes(',')) break
    const fields = raw.split(',')
    cells += fields.length
    if (fields.length > 1024 || cells > 1000000 || rows.length >= 100000)
      throw new RangeError('Too many character list cells')
    rows.push({ line, slot: integer(fields[0]!, 'slot at line ' + line), fields })
  }
  return { category, distribution, location, encoding, columns, rows, cells }
}
