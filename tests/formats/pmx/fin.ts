/** An original two-panel model. Only its PMX 2.1 variant uses spherical and dual-quaternion weights. */
export function fin({ legacy = false, empty = false, opaque = false } = {}) {
  const b = Buffer.alloc(4096)
  let p = 0
  function u(...n: number[]) {
    for (const v of n) p = b.writeUInt8(v, p)
  }
  function f(...n: number[]) {
    for (const v of n) p = b.writeFloatLE(v, p)
  }
  function i(...n: number[]) {
    for (const v of n) p = b.writeInt32LE(v, p)
  }
  function text(value: string) {
    const bytes = Buffer.from(value, legacy ? 'utf16le' : 'utf8')
    i(bytes.length)
    p += bytes.copy(b, p)
  }
  function names(s: string) {
    text(s)
    text(s + ' EN')
  }
  u(80, 77, 88, 32)
  f(legacy ? 2 : 2.1)
  u(opaque ? 10 : 8, legacy ? 0 : 1, 0, 2, 1, 1, 1, 1, 2)
  if (opaque) u(42, 19)
  names('Fin')
  names('Source note')
  i(empty ? 0 : 4)
  const firstVertex = p
  if (!empty) {
    for (const [j, v] of [
      [-1, 0, 0],
      [0, 1, 0],
      [1, 0, 0],
      [0, -1, 0],
    ].entries()) {
      f(...v, 0, 0, -1, 0, 0)
      if (j === 0) {
        u(legacy ? 1 : 3, 0, 1)
        f(0.75)
        if (!legacy) f(0, 0, 0, 0, 1, 0, 0, -1, 0)
      } else if (j === 2) {
        u(legacy ? 2 : 4, 0, 1, 255, 255)
        f(0.75, 0.25, 0, 0)
      } else u(0, 1)
      f(1)
    }
    i(6)
    for (const v of [0, 1, 3, 1, 2, 3]) p = b.writeUInt16LE(v, p)
    i(1)
    text('fabric.bmp')
    i(2)
    for (const panel of ['Port', 'Starboard']) {
      names(panel)
      f(1, 0.75, 0.5, 1, 0, 0, 0, 1, 0.2, 0.2, 0.2)
      u(1)
      f(0, 0, 0, 1, 1)
      u(0, 255, 0, 1, 0)
      text('Weave')
      i(3)
    }
  } else i(0, 0, 0)
  i(2)
  for (const name of ['Tip', 'Root']) {
    names(name)
    f(0, 0, 0)
    u(name === 'Tip' ? 1 : 255)
    i(0)
    u(30, 0)
    f(0, 1, 0)
  }
  i(empty ? 0 : legacy ? 1 : 2)
  let impulse = 0
  if (!empty) {
    names('Lift')
    u(4, 1)
    i(1)
    u(2, 0)
    f(0, 0.25, 0)
    if (!legacy) {
      names('Wind')
      u(4, 10)
      i(1)
      impulse = p
      u(1, 0, 1)
      f(0, 0, 1, 0, 1, 0)
    }
  }
  i(1)
  names('Skeleton')
  u(0)
  i(2)
  u(0, 1, 0, 0)
  const physics = p
  i(2)
  for (const j of [0, 1]) {
    names('Body ' + j)
    u(j === 0 ? 255 : 1, j, 0, 128, j)
    f(1, 1, 1, 0, 0, 0, 0, 0, 0, 2, 0.1, 0.2, 0.3, 0.4)
    u(j)
  }
  i(1)
  names('Link')
  u(legacy ? 0 : 5, 0, 0, 1, 0)
  for (let n = 0; n < 24; n++) f(n / 4)
  let anchor = 0
  if (!legacy) {
    i(empty ? 0 : 1)
    if (!empty) {
      names('Cloth')
      u(0, 0, 4, 0, 255, 7)
      i(3, 10)
      f(2, 0.1)
      i(3)
      for (let n = 0; n < 18; n++) f(n / 32)
      i(1, 2, 3, 4)
      f(0.125, 0.5, 0.75)
      i(1)
      anchor = p
      u(0, 0, 1, 0, 1)
      i(2)
      u(1, 0, 3, 0)
    }
  }
  return { bytes: b.subarray(0, p), anchor, physics, impulse, firstVertex }
}
