import { maxWindow } from '../io/source'

export type BlockDecoder = (
  kind: number,
  packed: Uint8Array,
  size: number,
) => Uint8Array<ArrayBuffer>

/** Instantiate once per worker. The caller owns each returned block. */
export async function createBlockDecoder(wasm: BufferSource): Promise<BlockDecoder> {
  const { instance } = await WebAssembly.instantiate(wasm)
  const {
    memory,
    block_prepare,
    block_decode,
    block_error,
    block_error_length,
    block_error_offset,
  } = instance.exports
  if (
    !(memory instanceof WebAssembly.Memory) ||
    typeof block_prepare !== 'function' ||
    typeof block_decode !== 'function' ||
    typeof block_error !== 'function' ||
    typeof block_error_length !== 'function' ||
    typeof block_error_offset !== 'function'
  ) {
    throw new TypeError('Invalid block decoder module')
  }

  const utf8 = new TextDecoder()
  const failure = (kind: number) => {
    const pointer = block_error() >>> 0
    const length = block_error_length()
    const offset = block_error_offset()
    const message = utf8.decode(new Uint8Array(memory.buffer, pointer, length))
    return new Error('Unity method ' + kind + ' at packed byte ' + offset + ': ' + message)
  }

  return (kind, packed, size) => {
    // Reject invalid JS numbers before the Wasm ABI can truncate them to i32.
    if (kind !== 1 && kind !== 2 && kind !== 3)
      throw new RangeError('Unsupported Unity block method')
    if (!Number.isSafeInteger(size) || size < 1 || size > maxWindow)
      throw new RangeError('Invalid unpacked block size')
    if (!(packed instanceof Uint8Array) || packed.byteLength < 1 || packed.byteLength > maxWindow)
      throw new RangeError('Invalid packed block size')

    // Both calls can grow memory, detaching any views acquired before the call.
    const input = block_prepare(kind, packed.byteLength, size) >>> 0
    if (!input) throw failure(kind)
    new Uint8Array(memory.buffer, input, packed.byteLength).set(packed)
    const output = block_decode() >>> 0
    if (!output) throw failure(kind)
    return new Uint8Array(memory.buffer, output, size).slice()
  }
}
