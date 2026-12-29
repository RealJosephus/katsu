import { check, record, type RecordValue } from './glb'

interface Range {
  start: number
  end: number
}

interface Edit extends Range {
  text: string
}

function apply(json: string, range: Range, edits: Edit[]) {
  const parts: string[] = []
  let from = range.start
  for (const { start, end, text } of edits.sort((a, b) => a.start - b.start)) {
    check(from <= start && end <= range.end, 'Overlapping JSON edits')
    parts.push(json.slice(from, start), text)
    from = end
  }
  parts.push(json.slice(from, range.end))
  return parts.join('')
}

// The JSON has already passed JSON.parse. Locate tokens in the original text so
// updating a reference cannot round an opaque 64-bit ID or rewrite unrelated data.
export class Metadata {
  hasOpaqueReferences = false
  private readonly json: string
  private readonly ranges = new WeakMap<object, Range>()
  private readonly properties = new WeakMap<object, Map<string, Range>>()
  private readonly edits: Edit[] = []

  constructor(json: string, root: RecordValue) {
    this.json = json
    const tokens = /"(?:[^"\\]|\\.)*"|[{}\[\],:]|[^\s{}\[\],:"]+/g
    function next() {
      const match = tokens.exec(json)
      check(match, 'Missing JSON token')
      return match[0]
    }

    const visit = (value: unknown, depth: number): Range => {
      check(depth <= 256, 'JSON nesting exceeds 256 levels')
      const token = next()
      const start = tokens.lastIndex - token.length
      if (token === '{') {
        const owner = record(value, 'JSON token ' + start)
        const props = new Map<string, Range>()
        this.properties.set(owner, props)
        let key = next()
        while (key !== '}') {
          const name: string = JSON.parse(key)
          check(!props.has(name), 'Duplicate JSON property ' + name)
          if (name === 'extras' || name === 'sparse' || (depth > 0 && name === 'extensions')) {
            this.hasOpaqueReferences = true
          }
          next()
          props.set(name, visit(owner[name], depth + 1))
          key = next()
          if (key === ',') key = next()
        }
      } else if (token === '[') {
        check(Array.isArray(value), 'Invalid array at JSON token ' + start)
        for (const [i, item] of value.entries()) {
          if (i) next()
          visit(item, depth + 1)
        }
        next()
      }
      const range = { start, end: tokens.lastIndex }
      if (value && typeof value === 'object') this.ranges.set(value, range)
      return range
    }
    visit(root, 0)
  }

  location(owner: RecordValue, name: string) {
    const range = this.properties.get(owner)?.get(name)
    check(range, 'Missing JSON property ' + name)
    return { ...range }
  }

  private changes(owner: RecordValue, values: RecordValue): Edit[] {
    return Object.entries(values).map(([name, value]) => {
      return { ...this.location(owner, name), text: JSON.stringify(value) }
    })
  }

  replace(owner: RecordValue, values: RecordValue) {
    this.edits.push(...this.changes(owner, values))
  }

  clone(owner: RecordValue, values: RecordValue) {
    return apply(this.json, this.ranges.get(owner)!, this.changes(owner, values))
  }

  append(array: RecordValue[], item: string) {
    const start = this.ranges.get(array)!.end - 1
    this.edits.push({ start, end: start, text: ',' + item })
  }

  render() {
    return apply(this.json, { start: 0, end: this.json.length }, this.edits)
  }
}
