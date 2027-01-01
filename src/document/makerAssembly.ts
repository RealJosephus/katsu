import { choicePatches } from './patterns'
import { supportsMakerVersion } from './maker'
import { skinPowerKeys } from './makerSkinLighting'
import { garmentFieldIds, garmentKeys, type GarmentSlot } from './makerGarmentColors'
import { readCard } from '../formats/kk'
import { garmentPatternEdits } from '../formats/kk/garmentEdits'
import { skinChannels, skinColorKeys } from '../formats/kk/skinColors'
import type { SkinPart } from '../formats/kk/skinDetails'
import { pupilKeys } from '../formats/kk/labels'
import {
  PatchMismatch,
  snapshot,
  spliceFields,
  verifyPatch,
  type Snapshot,
  type Replacement,
} from '../io/patch'
import { blobSource, span } from '../io/source'

export interface MakerLiveBindings {
  readonly face?: boolean
  readonly eyes?: boolean
  readonly foreground?: boolean
  readonly pupils?: boolean
  readonly tracking?: boolean
  readonly skinColors?: boolean
  readonly skinLighting?: boolean
  readonly skinDetails?: Readonly<Record<SkinPart, readonly number[]>>
  readonly garmentColors?: readonly GarmentSlot[]
  /** IDs resolved by the active garment binding, including zero when available. */
  readonly garmentPatterns?: readonly number[]
  readonly shaking?: boolean
}

/** Reread both snapshots. Only a live face binding can replace the baked
 * expression. Keep unknown plugin data and thumbnails in the identity. */
export async function matchesMakerAssembly(
  reference: Snapshot,
  candidate: Snapshot,
  signal?: AbortSignal,
  live: MakerLiveBindings = {},
) {
  signal?.throwIfAborted()
  if (
    (live.eyes && !live.face) ||
    ((live.foreground ||
      live.pupils ||
      live.skinColors ||
      live.skinLighting ||
      live.garmentColors) &&
      !live.eyes)
  )
    return false
  if ((live.tracking || live.shaking) && !live.pupils) return false
  if (live.garmentPatterns && !live.garmentColors) return false
  if (live.skinDetails && !live.skinLighting) return false
  if (reference.size !== candidate.size && !live.garmentPatterns) return false
  const read = (file: Snapshot) => readCard(blobSource(file.blob, file.token, file.version), signal)
  const [original, after] = await Promise.all([read(reference), read(candidate)])
  let before = original
  if (
    before.sex === undefined ||
    before.sex !== after.sex ||
    !supportsMakerVersion(before.version) ||
    before.version !== after.version ||
    before.fields.length !== 96 ||
    after.fields.length !== 96
  )
    return false

  // Align variable-width pattern IDs first. Only the declared active groups
  // may resize. All other fields below must still match in the resulting layout.
  const groups = new Set<string>()
  if (live.garmentColors) {
    const coordinate = before.coordinateType
    if (
      coordinate === undefined ||
      coordinate !== after.coordinateType ||
      !live.garmentColors.length
    )
      return false
    for (const slot of live.garmentColors)
      for (const key of garmentKeys(coordinate, slot)) groups.add(key)
  }
  if (live.garmentPatterns) {
    const available = new Set(live.garmentPatterns)
    const ids = (card: typeof original) => new Map(card.garmentPatterns.map((f) => [f.id, f.value]))
    const previous = ids(before),
      next = ids(after)
    const changes = new Map<string, number>()
    for (const group of groups) {
      const key = group + '.pattern'
      const from = previous.get(key),
        to = next.get(key)
      if (from === undefined || to === undefined || !available.has(from) || !available.has(to))
        return false
      if (from !== to) changes.set(key, to)
    }
    if (changes.size) {
      const input = blobSource(reference.blob, reference.token, reference.version)
      const plan = await garmentPatternEdits(input, changes, signal)
      reference = snapshot(spliceFields(reference, plan))
      if (reference.size !== candidate.size) return false
      before = await read(reference)
    }
  }
  const edits: Replacement[] = []
  if (live.tracking) {
    if (before.tracking.length !== 4 || after.tracking.length !== 4) return false
    for (const [index, field] of before.tracking.entries()) {
      const current = after.tracking[index]!
      if (field.id !== current.id || field.offset !== current.offset) return false
      if (field.encoding === 'fixint') {
        if (
          current.encoding !== 'fixint' ||
          field.look.targetOffset !== current.look.targetOffset ||
          field.look.angleOffset !== current.look.angleOffset
        )
          return false
        if (field.value !== current.value)
          edits.push(...choicePatches(reference, field, current.value))
      } else {
        if (current.encoding !== 'f32be') return false
        if (!Object.is(field.value, current.value)) replaceFloat(field.offset, current.value)
      }
    }
  }
  function replaceFloat(offset: number, value: number) {
    const data = new Uint8Array(4)
    new DataView(data.buffer).setFloat32(0, value)
    edits.push({ at: span(reference, offset, 4), data })
  }
  if (live.foreground) {
    if (before.foreground.length !== 2 || after.foreground.length !== 2) return false
    for (const [index, field] of before.foreground.entries()) {
      const current = after.foreground[index]!
      if (field.id !== current.id || field.offset !== current.offset) return false
      if (field.value !== current.value)
        edits.push(...choicePatches(reference, field, current.value))
    }
  }
  if (live.face) {
    if (before.expressions.length !== 3 || after.expressions.length !== 3) return false
    if (before.patterns.length !== after.patterns.length) return false
    // A live eye rig must be able to resolve its initial selection even when
    // the two cards happen to contain identical opaque pattern bytes.
    if (live.eyes && !before.patterns.some((field) => field.id === 'status.eyesPtn')) return false
    for (const [index, field] of before.patterns.entries()) {
      const current = after.patterns[index]!
      if (
        field.id !== current.id ||
        field.offset !== current.offset ||
        field.tongueOffset !== current.tongueOffset
      )
        return false
      if (field.value !== current.value) {
        if (field.id === 'status.eyesPtn' && !live.eyes) return false
        edits.push(...choicePatches(reference, field, current.value))
      }
    }
    for (const [index, field] of before.expressions.entries()) {
      const current = after.expressions[index]!
      if (
        field.id !== current.id ||
        field.offset !== current.offset ||
        field.encoding !== current.encoding
      )
        return false
      if (Object.is(current.value, field.value)) continue
      const data =
        field.encoding === 'bool' ? Uint8Array.of(0xc2 + current.value) : new Uint8Array(4)
      if (field.encoding === 'f32be') new DataView(data.buffer).setFloat32(0, current.value)
      edits.push({ at: span(reference, field.offset, data.length), data })
    }
  }
  if (live.pupils) {
    if (before.pupils.length !== pupilKeys.length || after.pupils.length !== pupilKeys.length)
      return false
    if (live.shaking) {
      if (
        before.eyesShaking === undefined ||
        after.eyesShaking === undefined ||
        before.eyesShakingOffset === undefined ||
        before.eyesShakingOffset !== after.eyesShakingOffset
      )
        return false
      if (before.eyesShaking !== after.eyesShaking)
        edits.push({
          at: span(reference, before.eyesShakingOffset, 1),
          data: Uint8Array.of(after.eyesShaking ? 0xc3 : 0xc2),
        })
    } else if (before.eyesShaking !== false || after.eyesShaking !== false) return false
  }
  if (live.skinColors) {
    const count = skinChannels.length * skinColorKeys.length
    if (before.skinColors.length !== count || after.skinColors.length !== count) return false
  }
  if (live.skinLighting) {
    const line = before.skinLine
    const next = after.skinLine
    if (!line || !next || line.offset !== next.offset) return false
    if (line.value !== next.value)
      edits.push({ at: span(reference, line.offset, 1), data: Uint8Array.of(0xc2 + next.value) })
    for (const id of skinPowerKeys) {
      const from = before.scalars.find((field) => field.id === id)
      const to = after.scalars.find((field) => field.id === id)
      if (!from || !to || from.offset !== to.offset) return false
      if (!Object.is(from.value, to.value)) replaceFloat(from.offset, to.value)
    }
  }
  if (live.skinDetails) {
    for (const part of ['face', 'body'] as const) {
      const id = part + '.detailId'
      const from = before.skinDetails.find((field) => field.id === id)
      const to = after.skinDetails.find((field) => field.id === id)
      const choices = live.skinDetails[part]
      if (
        !from ||
        !to ||
        from.offset !== to.offset ||
        !choices.includes(from.value) ||
        !choices.includes(to.value)
      )
        return false
      if (from.value !== to.value) edits.push(...choicePatches(reference, from, to.value))
    }
  }
  // Keep inactive outfits, unbound pattern IDs and other slot data in the identity.
  const dyes = new Set<string>()
  if (groups.size) {
    for (const group of groups) for (const id of garmentFieldIds(group)) dyes.add(id)
    for (const card of [before, after]) {
      if (card.garmentColors.filter((field) => dyes.has(field.id)).length !== dyes.size)
        return false
    }
  }
  function controls(card: typeof before) {
    return [
      ...card.fields,
      ...(live.pupils ? card.pupils : []),
      ...(live.skinColors ? card.skinColors : []),
      ...(dyes.size ? card.garmentColors.filter((field) => dyes.has(field.id)) : []),
    ]
  }
  const floats = controls(before)
  const next = controls(after)
  for (const [index, field] of floats.entries()) {
    const current = next[index]!
    if (current.id !== field.id || current.offset !== field.offset) return false
    if (Object.is(current.value, field.value)) continue
    replaceFloat(field.offset, current.value)
  }
  try {
    await verifyPatch(reference, candidate.blob, edits, signal)
    return true
  } catch (error) {
    if (error instanceof PatchMismatch) return false
    throw error
  }
}
