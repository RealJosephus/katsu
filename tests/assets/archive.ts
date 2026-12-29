import { crc32, deflateRawSync } from 'node:zlib'

export function small(...values: number[]) {
  const bytes = Buffer.alloc(values.length * 2)
  values.forEach((value, i) => bytes.writeUInt16LE(value, 2 * i))
  return bytes
}

export function words(...values: number[]) {
  const bytes = Buffer.alloc(values.length * 4)
  values.forEach((value, i) => bytes.writeUInt32LE(value, 4 * i))
  return bytes
}

function wide(...values: number[]) {
  const bytes = Buffer.alloc(values.length * 8)
  values.forEach((value, i) => bytes.writeBigUInt64LE(BigInt(value), 8 * i))
  return bytes
}

interface Member {
  name: string | Buffer
  bytes?: Buffer
  method?: number
  flags?: number
  descriptor?: 'bare' | 'signed'
  wideSizes?: boolean
  extra?: Buffer
  comment?: Buffer
}

export function archive(
  members: Member[],
  options: { prefix?: number; zip64?: boolean; comment?: Buffer } = {},
) {
  const { prefix = 0, zip64 = false, comment = Buffer.alloc(0) } = options
  const locals: Buffer[] = []
  const records: Buffer[] = []
  let offset = prefix
  for (const item of members) {
    const name = Buffer.from(item.name)
    const contents = item.bytes ?? Buffer.alloc(0)
    const method = item.method ?? 0
    const packed = method === 8 ? deflateRawSync(contents) : contents
    const checksum = crc32(contents)
    const stream = item.descriptor !== undefined
    const flags = (item.flags ?? 0) | (stream ? 8 : 0)
    const version = item.wideSizes || prefix ? 45 : 20
    const common = small(version, flags, method, 0, 0)
    const sizes = words(packed.length, contents.length)
    const indicator = words(0xffffffff, 0xffffffff)
    const extra = item.extra ?? Buffer.alloc(0)
    const memberComment = item.comment ?? Buffer.alloc(0)
    const localExtra = item.wideSizes
      ? Buffer.concat([
          small(1, 16),
          stream ? wide(0, 0) : wide(contents.length, packed.length),
          extra,
        ])
      : extra
    const local = Buffer.concat([
      words(0x04034b50),
      common,
      words(stream ? 0 : checksum),
      item.wideSizes ? indicator : stream ? words(0, 0) : sizes,
      small(name.length, localExtra.length),
      name,
      localExtra,
      packed,
      stream
        ? Buffer.concat([
            item.descriptor === 'signed' ? words(0x08074b50) : Buffer.alloc(0),
            words(checksum),
            item.wideSizes ? wide(packed.length, contents.length) : sizes,
          ])
        : Buffer.alloc(0),
    ])
    const extended = Buffer.concat([
      item.wideSizes ? wide(contents.length, packed.length) : Buffer.alloc(0),
      prefix ? wide(offset) : Buffer.alloc(0),
    ])
    const centralExtra = extended.length
      ? Buffer.concat([small(1, extended.length), extended, extra])
      : extra
    const record = Buffer.concat([
      words(0x02014b50),
      small(version),
      common,
      words(checksum),
      item.wideSizes ? indicator : sizes,
      small(name.length, centralExtra.length, memberComment.length, 0, 0),
      words(0, prefix ? 0xffffffff : offset),
      name,
      centralExtra,
      memberComment,
    ])
    locals.push(local)
    records.push(record)
    offset += local.length
  }
  // The format permits central entries to use a different order than local records.
  const central = Buffer.concat(records.reverse())
  const count = members.length
  const wideEnd = zip64
    ? Buffer.concat([
        words(0x06064b50),
        wide(44),
        small(45, 45),
        words(0, 0),
        wide(count, count, central.length, offset),
        words(0x07064b50, 0),
        wide(offset + central.length),
        words(1),
      ])
    : Buffer.alloc(0)
  const bytes = Buffer.concat([
    ...locals,
    central,
    wideEnd,
    words(0x06054b50),
    small(0, 0),
    zip64 ? small(0xffff, 0xffff) : small(count, count),
    zip64 ? words(0xffffffff, 0xffffffff) : words(central.length, offset),
    small(comment.length),
    comment,
  ])
  return { bytes, central: offset - prefix, trailer: offset - prefix + central.length }
}
