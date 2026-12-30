import { sampleCard, samplePreview } from './kk'
import { sampleStudio } from './studio'

/** One saved actor with independent FK and IK switches, scrambled targets and no Timeline. */
export function sampleControls(savedSex = 1) {
  const body = sampleStudio()
  const start = samplePreview().length
  const tree = start + 8 + 4
  const header = Buffer.alloc(57)
  header.writeInt32LE(42, 0)
  header.writeInt32LE(42, 8)
  for (const i of [36, 40, 44]) header.writeFloatLE(1, i)
  header[52] = 1
  header.writeInt32LE(savedSex, 53)
  const card = sampleCard().subarray(start)
  function table(ids: number[], key: number) {
    const b = Buffer.alloc(4 + ids.length * 44)
    b.writeInt32LE(ids.length)
    ids.forEach((id, index) => {
      const offset = 4 + 44 * index
      b.writeInt32LE(id, offset)
      b.writeInt32LE(key + id, offset + 4)
      ;[id, -0.25, 2, 0, id * 10, 0, 1, 1, 1].forEach((value, i) =>
        b.writeFloatLE(value, offset + 8 + i * 4),
      )
    })
    return b
  }
  const bones = table([3, 5], 100)
  const ik = table([1, 0, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2], 200)
  const pose = Buffer.alloc(108)
  pose.writeInt32LE(33, 12)
  pose.writeInt32LE(2, 20)
  pose.writeFloatLE(0.375, 33)
  pose[37] = 1
  pose.writeInt32LE(555, 38)
  pose.writeFloatLE(-1, 46)
  pose.set([1, 0, 0, 1, 0, 1, 1, 1, 0, 0, 1, 0, 0, 1], 78)
  pose[92] = 1
  pose.writeFloatLE(1.5, 100)
  pose.writeFloatLE(2.5, 104)
  return Buffer.concat([
    body.subarray(0, tree),
    header,
    card,
    bones,
    ik,
    Buffer.alloc(4),
    pose,
    Buffer.alloc(16),
    Buffer.from('\x02{}'),
    Buffer.alloc(28),
    body.subarray(tree + 65 + 59),
  ])
}
