import { expect, it } from 'vitest'
import { inspectFile, prepareCopy } from '../../src/document/files'
import { matchesMakerAssembly } from '../../src/document/makerAssembly'
import { snapshot } from '../../src/io/patch'
import { sampleCard } from '../fixtures/kk'

for (const edition of ['KK', 'KK SP'] as const) {
  it('reuses ' + edition + ' geometry only across independently reopened shape edits', async () => {
    const reference = snapshot(new Blob([sampleCard(edition, true)]))
    const { fields } = await inspectFile(reference, 'Model.png')
    const edits = fields.slice(0, 96).map(({ id }, index) => ({ field: id, value: index / 32 - 1 }))
    const { copy } = await prepareCopy(reference, edits)
    const reopened = snapshot(new File([copy], 'Other.png'))
    expect(await matchesMakerAssembly(reference, reopened)).toBe(true)
    expect(await matchesMakerAssembly(reopened, reference)).toBe(true)
    expect(await matchesMakerAssembly(reference, snapshot(reference.blob))).toBe(true)
    const adjusted = await prepareCopy(reopened, [{ field: 'face.cheekGlossPower', value: 0 }])
    expect(await matchesMakerAssembly(reference, snapshot(adjusted.copy))).toBe(false)
    expect(await matchesMakerAssembly(reference, snapshot(new Blob([copy, '!'])))).toBe(false)
  })
}

it('keeps opaque plugin bytes and outfit data in the assembly identity', async () => {
  const header = Uint8Array.of(4, 75, 75, 69, 120, 2, 0, 0, 0, 4, 0, 0, 0)
  const bytes = new Uint8Array(
    await new Blob([sampleCard(), header, Uint8Array.of(1, 2, 3, 4)]).arrayBuffer(),
  )
  const reference = snapshot(new Blob([bytes]))
  bytes[bytes.length - 1] = 5
  expect(await matchesMakerAssembly(reference, snapshot(new Blob([bytes])))).toBe(false)
  bytes[bytes.length - 1] = 4
  const at = new TextDecoder('latin1').decode(bytes).indexOf('parts')
  expect(at).toBeGreaterThan(0)
  bytes[at] = 0x50
  expect(await matchesMakerAssembly(reference, snapshot(new Blob([bytes])))).toBe(false)
})

it('rejects unsupported editions and propagates aborts and invalid input', async () => {
  const sun = snapshot(new Blob([sampleCard('KKS')]))
  expect(await matchesMakerAssembly(sun, sun)).toBe(false)
  const base = sampleCard()
  const original = snapshot(new Blob([base]))
  const control = new AbortController()
  control.abort()
  await expect(matchesMakerAssembly(original, original, control.signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
  base[0] = 0
  await expect(matchesMakerAssembly(original, snapshot(new Blob([base])))).rejects.toThrow()
})
