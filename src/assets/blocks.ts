import { maxWindow } from '../io/source'

export type BlockDecoder = (
  kind: number,
  packed: Uint8Array,
  size: number,
) => Uint8Array<ArrayBuffer>

export type TextureFormat = 'bc1' | 'bc3' | 'bc7'
export type TextureDecoder = (
  format: TextureFormat,
  packed: Uint8Array,
  width: number,
  height: number,
  sampling?: 'kkMask',
) => Uint8Array<ArrayBuffer>

/** Instantiate once per worker. The caller owns each returned block. */
export async function createDecoders(wasm: BufferSource) {
  const { instance } = await WebAssembly.instantiate(wasm)
  const {
    memory,
    block_prepare,
    texture_prepare,
    block_decode,
    block_error,
    block_error_length,
    block_error_offset,
  } = instance.exports
  if (
    !(memory instanceof WebAssembly.Memory) ||
    typeof block_prepare !== 'function' ||
    typeof texture_prepare !== 'function' ||
    typeof block_decode !== 'function' ||
    typeof block_error !== 'function' ||
    typeof block_error_length !== 'function' ||
    typeof block_error_offset !== 'function'
  ) {
    throw new TypeError('Invalid block decoder module')
  }

  const utf8 = new TextDecoder()
  const failure = (label: string) => {
    const pointer = block_error() >>> 0
    const length = block_error_length()
    const offset = block_error_offset()
    const message = utf8.decode(new Uint8Array(memory.buffer, pointer, length))
    return new Error(label + ' at packed byte ' + offset + ': ' + message)
  }

  function checkInput(packed: Uint8Array) {
    if (!(packed instanceof Uint8Array) || packed.byteLength < 1 || packed.byteLength > maxWindow)
      throw new RangeError('Invalid packed block size')
  }
  // Both calls can grow memory, detaching any views acquired before the call.
  const consume = (label: string, input: number, packed: Uint8Array, size: number) => {
    if (!input) throw failure(label)
    new Uint8Array(memory.buffer, input, packed.byteLength).set(packed)
    const output = block_decode() >>> 0
    if (!output) throw failure(label)
    return new Uint8Array(memory.buffer, output, size).slice()
  }

  const block: BlockDecoder = (kind, packed, size) => {
    // Reject invalid JS numbers before the Wasm ABI can truncate them to i32.
    if (kind !== 1 && kind !== 2 && kind !== 3)
      throw new RangeError('Unsupported Unity block method')
    if (!Number.isSafeInteger(size) || size < 1 || size > maxWindow)
      throw new RangeError('Invalid unpacked block size')
    checkInput(packed)
    return consume(
      'Unity method ' + kind,
      block_prepare(kind, packed.byteLength, size) >>> 0,
      packed,
      size,
    )
  }

  const texture: TextureDecoder = (format, packed, width, height, sampling) => {
    if (format !== 'bc1' && format !== 'bc3' && format !== 'bc7')
      throw new RangeError('Unsupported texture format')
    if (
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width < 1 ||
      height < 1 ||
      width * height > maxWindow / 4
    )
      throw new RangeError('Invalid texture dimensions')
    checkInput(packed)
    const kind = format === 'bc1' ? 1 : format === 'bc3' ? 3 : 7
    const palette = sampling === 'kkMask' && kind !== 7 ? 0x100 : 0
    const input = texture_prepare(kind | palette, packed.byteLength, width, height) >>> 0
    return consume(format, input, packed, width * height * 4)
  }
  return { block, texture }
}

export async function createBlockDecoder(wasm: BufferSource): Promise<BlockDecoder> {
  return (await createDecoders(wasm)).block
}
