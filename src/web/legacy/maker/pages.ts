import { bodyScalars, type MakerShape } from '../../../document/maker'
import type { PupilKey } from '../../../formats/kk/labels'

export const categories = {
  face: ['faceAll', 'ears', 'chin', 'cheeks', 'eyebrows', 'eyeShape', 'eyes', 'faceShapes'],
  body: ['bodyAll', 'upper', 'lower', 'arms', 'legs', 'bodyShapes'],
} as const

/** CustomScene selects the first subpage in both groups before showing the face. */
export const initialMakerSelection = {
  category: 'face',
  face: 'faceAll',
  body: 'bodyAll',
} as const

export const generalShapes = {
  faceAll: ['f0', 'f1', 'f2', 'f3', 'f4', 'f5'],
  bodyAll: ['b0', 'b1'],
} as const

// The submenu slot stays in the source coordinate system of its category.
const sections = {
  faceAll: { slot: 0, fields: [...generalShapes.faceAll, 'face.detailPower'] },
  bodyAll: {
    slot: 0,
    fields: [...generalShapes.bodyAll, 'body.detailPower', 'body.skinGlossPower'],
  },
  ears: { slot: 1, fields: ['f47', 'f48', 'f49', 'f50', 'f51'] },
  chin: { slot: 2, fields: ['f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12', 'f13'] },
  cheeks: { slot: 3, fields: ['f14', 'f15', 'f16', 'f17', 'f18', 'face.cheekGlossPower'] },
  eyebrows: { slot: 4, fields: ['f19', 'f20', 'f21', 'f22', 'f23'] },
  eyeShape: {
    slot: 5,
    fields: [
      'f24',
      'f25',
      'f26',
      'f27',
      'f28',
      'f29',
      'f30',
      'f31',
      'f32',
      'f33',
      'f34',
      'f35',
      'f36',
      'f37',
    ],
  },
  eyes: { slot: 6, fields: [] },
  upper: { slot: 2, fields: ['b2', 'b3', 'b14', 'b15', 'b16', 'b17', 'b18', 'b19'] },
  lower: { slot: 3, fields: ['b20', 'b21', 'b22', 'b23', 'b24', 'b25', 'b26', 'b27'] },
  arms: { slot: 4, fields: ['b37', 'b38', 'b39', 'b40', 'b41', 'b42', 'b43'] },
  legs: { slot: 5, fields: ['b28', 'b29', 'b30', 'b31', 'b32', 'b33', 'b34', 'b35', 'b36'] },
} as const satisfies Record<string, { slot: number; fields: readonly MakerShape[] }>

const groups = {
  faceShapes: [
    generalShapes.faceAll,
    sections.chin.fields,
    ['f14', 'f15', 'f16', 'f17', 'f18'],
    sections.eyebrows.fields,
    sections.eyeShape.fields,
    ['f38', 'f39', 'f40'],
    ['f41', 'f42', 'f43', 'f44', 'f45', 'f46'],
    sections.ears.fields,
  ],
  bodyShapes: [
    generalShapes.bodyAll,
    [
      'b4',
      'b5',
      'b6',
      'b7',
      'b8',
      'b9',
      'b10',
      bodyScalars[0],
      bodyScalars[1],
      'b11',
      'b12',
      'b13',
      bodyScalars[2],
    ],
    sections.upper.fields,
    sections.lower.fields,
    sections.arms.fields,
    sections.legs.fields,
  ],
} as const satisfies Record<string, readonly (readonly MakerShape[])[]>

export const pages = {
  ...sections,
  faceShapes: { slot: 11, fields: groups.faceShapes.flat() },
  bodyShapes: { slot: 10, fields: groups.bodyShapes.flat() },
}

export type OverviewPage = keyof typeof groups
export function overviewGroups(page: OverviewPage, male: boolean) {
  return groups[page].map((group) =>
    Array.from<MakerControl>(group).filter(
      (id) => !male || !['b0', 'b10', 'b11', 'b12', 'b13'].includes(id),
    ),
  )
}

// The overview dispatches hidden body sliders too, followed by the three
// independent controls. Stock male height ignores the slider callback.
export function overviewOrder(page: OverviewPage, lockHeight: boolean) {
  if (page === 'faceShapes') return pages.faceShapes.fields
  return [
    ...pages.bodyShapes.fields.filter(
      (id) => !id.startsWith('body.') && (!lockHeight || id !== 'b0'),
    ),
    ...bodyScalars,
  ]
}

export type MakerCategory = keyof typeof categories
export type MakerPage = keyof typeof pages
export type MakerControl = (typeof pages)[MakerPage]['fields'][number] | PupilKey
