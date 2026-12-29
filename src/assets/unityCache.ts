import { maxWindow } from '../io/source'
import type { UnityBlock } from './unity'

// A byte cap alone permits large numbers of one-byte entries.
const maxEntries = 4096

type Bytes = Uint8Array<ArrayBuffer>

/** Keys belong to one immutable directory and one logical file reader. */
export class DecodedBlocks {
  private readonly limit: number
  private readonly entries = new Map<UnityBlock, Bytes>()
  private epoch = 0
  private size = 0
  private evicted = false

  constructor(limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > maxWindow)
      throw new RangeError('Invalid UnityFS cache byte limit')
    this.limit = limit
  }

  get bytes() {
    return this.size
  }

  clear() {
    this.epoch++
    this.entries.clear()
    this.size = 0
  }

  private retain(block: UnityBlock, bytes: Bytes) {
    const old = this.entries.get(block)
    if (old) {
      this.entries.delete(block)
      this.size -= old.length
    }
    while (this.size + bytes.length > this.limit || this.entries.size >= maxEntries) {
      this.evicted = true
      const oldest = this.entries.keys().next().value!
      this.size -= this.entries.get(oldest)!.length
      this.entries.delete(oldest)
    }
    this.entries.set(block, bytes)
    this.size += bytes.length
  }

  /** Delay both admission and LRU updates until the entire read succeeds. */
  begin() {
    const epoch = this.epoch
    const pending = new DecodedBlocks(this.limit)
    return {
      get: (block: UnityBlock) => {
        if (epoch !== this.epoch) return
        const bytes = this.entries.get(block)
        if (bytes) pending.retain(block, bytes)
        return bytes
      },
      add: (block: UnityBlock, decoded: Bytes) => {
        if (epoch !== this.epoch || decoded.length > this.limit) return
        // Never pin a larger backing allocation or a decoder's temporary view.
        pending.retain(block, new Uint8Array(decoded))
      },
      commit: () => {
        if (epoch !== this.epoch) return
        // A single range visits each block at most once. If it filled the
        // entire LRU, no older entry can precede the surviving suffix.
        if (pending.evicted) {
          this.entries.clear()
          this.size = 0
        }
        for (const [block, bytes] of pending.entries) this.retain(block, bytes)
      },
    }
  }
}

export type BlockRead = ReturnType<DecodedBlocks['begin']>
