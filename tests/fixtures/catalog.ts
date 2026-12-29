export const families = ['MMD', 'KK / KKS', 'VRM', 'Mixed'] as const
export type Family = (typeof families)[number]

export interface Baseline {
  readonly family: Family
  readonly title: string
  readonly source: string
  readonly units: string
  readonly setup: string
  readonly check: string
  readonly pending: string
}

export function register(entries: readonly Baseline[]): readonly Baseline[] {
  return families.map((family) => {
    const matches = entries.filter((entry) => entry.family === family)
    const entry = matches[0]
    if (matches.length !== 1 || !entry || Object.values(entry).some((value) => !value.trim())) {
      throw new Error('Expected one complete baseline for ' + family)
    }
    return Object.freeze({ ...entry })
  })
}

export const catalog = register([
  {
    family: 'MMD',
    title: 'Camera motion',
    source: 'VMD 0002',
    units: 'Degrees · 30 fps',
    setup: 'Two camera keys, two projections, one light and one self-shadow key.',
    check:
      'Set frame 30 to 42°. Compare all 233 bytes outside the angle field against the source. Reopen and edit frame 0.',
    pending: 'Playback and a second save in MikuMikuDance 9.32.',
  },
  {
    family: 'KK / KKS',
    title: 'Character shape',
    source: 'Custom 0.0.0',
    units: 'Unitless · float32',
    setup: '44 body and 52 face values with out-of-range controls.',
    check:
      'Set height to 1.13 and face width to −0.16. Decode the two floats independently and check the remaining bytes.',
    pending: 'Maker and Studio callbacks, deformation and outfits in both generations.',
  },
  {
    family: 'VRM',
    title: 'Expression clips',
    source: 'VRMA 1.0 · GLB 2.0',
    units: 'Seconds · weight',
    setup: 'Two animation clips share one expression output.',
    check:
      'Change the second smile at 1.5 s to 0.375. Check both accessors, the first peak of 1 and the arm and gaze tracks.',
    pending: 'Retargeting and playback on two avatars in UniVRM.',
  },
  {
    family: 'Mixed',
    title: 'Instance bindings',
    source: 'Studio 1.0.4.2 · KKEx v3',
    units: 'Source IDs · seconds',
    setup: 'Two instances share an asset. Only the second owns the working target.',
    check:
      'Replace the second source and resolve its original target. A missing target must remain unbound. Never fall back to the root.',
    pending: 'Full scene playback and preservation of external bindings through Studio.',
  },
])
