/** A camera and light motion with two different projection flags. */
export function sampleMotion() {
  const bytes = new Uint8Array(233)
  bytes.set(new TextEncoder().encode('Vocaloid Motion Data 0002'))
  // The format's camera and lighting model tag in CP932.
  bytes.set([0x83, 0x4a, 0x83, 0x81, 0x83, 0x89, 0x81, 0x45, 0x8f, 0xc6, 0x96, 0xbe], 30)
  const view = new DataView(bytes.buffer)
  view.setUint32(58, 2, true)
  for (const key of [0, 1]) {
    const record = 62 + 61 * key
    view.setUint32(record, key * 30, true)
    view.setFloat32(record + 4, -15 - 10 * key, true)
    view.setFloat32(record + 8, 4 * key, true)
    view.setFloat32(record + 12, 9, true)
    view.setFloat32(record + 20, 0.125, true)
    view.setFloat32(record + 24, Math.PI / 2, true)
    for (let i = 0; i < 6; i++) bytes.set([20, 107, 20, 107], record + 32 + i * 4)
    view.setUint32(record + 56, 30 + 20 * key, true)
    bytes[record + 60] = key
  }
  view.setUint32(184, 1, true)
  view.setFloat32(192, 1, true)
  view.setFloat32(208, -1, true)
  view.setUint32(216, 1, true)
  bytes[224] = 1
  view.setFloat32(225, 0.5, true)
  return bytes
}
