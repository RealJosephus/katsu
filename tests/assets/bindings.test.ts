import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { inspectBindings, mixedSample } from '../fixtures/assets'

describe('reference bindings', () => {
  it('pins the sample to the actual UTF-8 bytes of its metadata inputs', () => {
    const { index, original, replacement, incomplete, tracks, dependency } = mixedSample()
    const motion = tracks[0].resource
    const pose = index.get(motion.path)?.entries[0]?.dependencies?.[0]
    expect(pose).toMatchObject({ kind: 'pose', path: dependency.token, digest: dependency.digest })
    for (const reference of [original, replacement, incomplete, motion, pose!]) {
      const source = index.get(reference.path!)!
      const bytes = Buffer.from(JSON.stringify(source.entries))
      const digest = createHash('sha256').update(bytes).digest('hex')
      expect(source).toMatchObject({ size: bytes.length, digest, version: reference.version })
      expect(reference.digest).toBe(digest)
      expect(index.resolve(reference)).toMatchObject({ status: 'resolved', candidate: { source } })
    }
  })

  it('keeps the selected work control separate from a same-path bone and the other instance', () => {
    const { index, actors, tracks, replacement, incomplete } = mixedSample()
    const before = inspectBindings(index, actors, tracks)
    expect(before.bindings.map((b) => b.target)).toEqual([
      'actor-2/work/left-ik/position',
      'actor-2/bone/wrist/position',
      'actor-2/gaze/eyes/direction',
      'actor-1/root/base/position',
    ])
    const second = { ...actors[1], asset: replacement, name: actors[0].name }
    const swapped = inspectBindings(index, [second, actors[0]], tracks)
    expect(swapped.bindings[0]?.target).toBe('actor-2/work/left-effector/position')
    expect(swapped.bindings.slice(1)).toEqual(before.bindings.slice(1))
    const missing = inspectBindings(index, [actors[0], { ...second, asset: incomplete }], tracks)
    expect(missing.bindings[0]).toMatchObject({
      status: 'unbound',
      target: null,
      track: tracks[0],
      message: 'Missing work target: left/hand',
    })
    expect(missing.bindings.slice(1)).toEqual(before.bindings.slice(1))
    const restored = inspectBindings(
      mixedSample().index,
      structuredClone(actors),
      structuredClone(tracks),
    )
    expect(restored).toEqual(before)
  })

  it('invalidates and repairs only the indirect dependency and its working track', () => {
    const { index, actors, tracks, dependency } = mixedSample()
    const before = inspectBindings(index, actors, tracks)
    const affected = [dependency.token, tracks[0].resource.path]
    expect(index.remove(dependency.token).affected).toEqual(affected)
    const missing = inspectBindings(index, actors, tracks)
    expect(missing.diagnostics).toMatchObject([
      {
        status: 'missing',
        owners: ['actor-2'],
        reference: { kind: 'pose', digest: dependency.digest },
      },
    ])
    expect(missing.bindings[0]).toMatchObject({ status: 'unbound', target: null })
    expect(missing.bindings.slice(1)).toEqual(before.bindings.slice(1))
    index.upsert({ ...dependency, version: '2', digest: 'c'.repeat(64) })
    const wrong = inspectBindings(index, actors, tracks)
    expect(wrong.diagnostics[0]?.status).toBe('conflict')
    expect(wrong.bindings[0]?.status).toBe('unbound')
    expect(index.upsert(dependency).affected).toEqual(affected)
    const repaired = inspectBindings(index, actors, tracks)
    expect(repaired.revision).toBe(before.revision + 3)
    expect(repaired.bindings).toEqual(before.bindings)
    expect(repaired.diagnostics).toEqual([])
  })

  it('reports the owners of an ambiguous source and keeps unresolved tracks intact', () => {
    const { index, actors, tracks, original } = mixedSample()
    const originalSource = index.get(original.path)!
    index.upsert({ ...originalSource, token: 'copy' })
    const duplicate = inspectBindings(index, actors, tracks)
    expect(duplicate.diagnostics).toMatchObject([
      {
        status: 'ambiguous',
        reference: original,
        owners: ['actor-1', 'actor-2'],
      },
    ])
    expect(duplicate.bindings.every((b) => b.target === null)).toBe(true)
    index.remove('copy')
    const lone = inspectBindings(index, [actors[0]], tracks)
    expect(lone.bindings.map((b) => b.status)).toEqual(['unbound', 'unbound', 'unbound', 'bound'])
    expect(lone.bindings[0]?.message).toContain('actor-2')
    expect(lone.bindings.map((b) => b.track)).toEqual(tracks)
  })

  it('never decides an ambiguous path, channel or instance using the first available target', () => {
    const { index, actors, tracks, original } = mixedSample()
    const entry = index.get(original.path)!.entries[0]!
    const work = entry.targets!.find((target) => target.kind === 'work')!
    index.upsert({
      token: 'multi',
      version: '1',
      size: 63,
      entries: [{ ...entry, targets: [...entry.targets!, { ...work, id: 'alternate' }] }],
    })
    const actor = { ...actors[1], asset: { kind: entry.kind, token: 'multi' } }
    const result = inspectBindings(
      index,
      [actor],
      [tracks[0], { ...tracks[1], channel: 'rotation' }],
    )
    expect(result.bindings).toMatchObject([
      { status: 'unbound', target: null, message: expect.stringMatching(/Ambiguous work/) },
      { status: 'unbound', target: null, message: expect.stringMatching(/Missing bone/) },
    ])
    expect(() => inspectBindings(index, [actor, actor], tracks)).toThrow(/actor identity/)
    expect(() => inspectBindings(index, actors, [tracks[0], tracks[0]])).toThrow(/track identity/)
    expect(() =>
      index.upsert({
        token: 'multi',
        version: '2',
        size: 63,
        entries: [{ ...entry, targets: [work, work] }],
      }),
    ).toThrow(/Duplicate control identity/)
  })
})
