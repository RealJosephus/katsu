import type { StudioRouteIndex } from './routes'

type Color = StudioRouteIndex['color']
const channels = ['r', 'g', 'b', 'a']

/** The scene reader has validated the JSON and its channel types. Keep original
 * spelling, whitespace and any unrelated or nested fields byte-for-byte. */
export function editRouteColor(json: string, before: Color, after: Color) {
  const tokens = [...json.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:"]+/g)]
  const seen = new Set<string>()
  let depth = 0,
    start = 0,
    result = ''
  const changes = channels.map((_, i) => {
    const value = after[i]!
    if (Object.is(value, before[i])) return
    return Object.is(value, -0) ? '-0.0' : String(value)
  })
  for (const [i, token] of tokens.entries()) {
    const text = token[0]
    if (text === '{' || text === '[') depth++
    else if (text === '}' || text === ']') depth--
    else if (depth === 1 && text === ':') {
      const key: string = JSON.parse(tokens[i - 1]![0])
      const index = channels.indexOf(key)
      if (index < 0) continue
      if (seen.has(key)) throw new Error('Ambiguous Studio route color channel ' + key)
      seen.add(key)
      const change = changes[index]
      if (change !== undefined) {
        const value = tokens[i + 1]!
        result += json.slice(start, value.index) + change
        start = value.index + value[0].length
      }
    }
  }
  const missing = channels.flatMap((key, i) =>
    !seen.has(key) && changes[i] !== undefined ? [JSON.stringify(key) + ':' + changes[i]] : [],
  )
  if (missing.length) {
    const end = tokens.at(-1)!.index
    result += json.slice(start, end) + (tokens.length > 2 ? ',' : '') + missing.join(',')
    start = end
  }
  const value = result + json.slice(start)
  if (new TextEncoder().encode(value).length > 4096)
    throw new RangeError('Oversized Studio route color')
  return value
}
