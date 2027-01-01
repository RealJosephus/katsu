import { expect, it } from 'vitest'
import { readMakerHeadState } from '../../src/formats/kk/headState'
import { memorySource } from '../../src/io/source'
import { wardrobeCard } from '../fixtures/wardrobe'

function read(status = {}, flags = '', signal?: AbortSignal) {
  const card = wardrobeCard({
    status: { hohoAkaRate: 1.25, siruLv: Uint8Array.of(2, 3, 1, 0, 1), tearsLv: 3, ...status },
  })
  const config = new TextEncoder().encode('<System><Etc>' + flags + '</Etc></System>')
  return readMakerHeadState(memorySource(card), memorySource(config), signal)
}

it('keeps the original rate and the face channel independent of the system switch', async () => {
  const state = { blushEnabled: false, blushRate: 1.25, faceLiquid: 2, tears: 3 }
  await expect(read()).resolves.toEqual(state)
  await expect(read({}, '<hohoAka>False</hohoAka>')).resolves.toEqual(state)
  await expect(read({ tearsLv: 0 }, '<hohoAka>True</hohoAka>')).resolves.toEqual({
    ...state,
    blushEnabled: true,
    tears: 0,
  })
})

it('rejects invalid face status and ambiguous settings', async () => {
  await expect(read({ tearsLv: 4 })).rejects.toThrow('head status')
  await expect(read({ siruLv: new Uint8Array(4) })).rejects.toThrow('liquid levels')
  await expect(read({ hohoAkaRate: Infinity })).rejects.toThrow('finite')
  await expect(read({}, '<hohoAka>true</hohoAka>'.repeat(2))).rejects.toThrow('Duplicate')
  await expect(read({}, '', AbortSignal.abort())).rejects.toThrow()
})
