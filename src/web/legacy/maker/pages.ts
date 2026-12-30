import type { MakerShape } from '../../../document/maker'

export const categories = {
  face: ['ears', 'chin'],
  body: ['upper', 'lower', 'arms', 'legs'],
} as const

// The submenu slot stays in the source coordinate system of its category.
export const pages = {
  ears: { slot: 1, fields: ['f47', 'f48', 'f49', 'f50', 'f51'] },
  chin: { slot: 2, fields: ['f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12', 'f13'] },
  upper: { slot: 2, fields: ['b2', 'b3', 'b14', 'b15', 'b16', 'b17', 'b18', 'b19'] },
  lower: { slot: 3, fields: ['b20', 'b21', 'b22', 'b23', 'b24', 'b25', 'b26', 'b27'] },
  arms: { slot: 4, fields: ['b37', 'b38', 'b39', 'b40', 'b41', 'b42', 'b43'] },
  legs: { slot: 5, fields: ['b28', 'b29', 'b30', 'b31', 'b32', 'b33', 'b34', 'b35', 'b36'] },
} as const satisfies Record<string, { slot: number; fields: readonly MakerShape[] }>

export type MakerCategory = keyof typeof categories
export type MakerPage = keyof typeof pages
export type MakerControl = (typeof pages)[MakerPage]['fields'][number]
