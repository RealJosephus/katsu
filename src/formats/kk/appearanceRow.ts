export interface AppearanceResource {
  readonly archive: string
  readonly name: string
}

export interface Choice {
  readonly id: number
  readonly label: string
  readonly thumbnail: AppearanceResource
}

export function resource(archive: string, name: string, expected: string): AppearanceResource {
  if (archive !== expected || !/^[a-zA-Z0-9_]+$/.test(name) || name === '0')
    throw new Error('Invalid Maker appearance resource')
  return { archive, name }
}

export const common = ['ID', 'Kind', 'Possess', 'Name'] as const
export const thumb = ['ThumbAB', 'ThumbTex'] as const
type Common = (typeof common)[number] | (typeof thumb)[number]

export function choice(id: number, get: (key: Common) => string, archive: string): Choice {
  const label = get('Name')
  if (get('ID') !== String(id) || get('Kind') !== '0' || !label || label.includes('\0'))
    throw new Error('Invalid Maker appearance row')
  return { id, label, thumbnail: resource(get('ThumbAB'), get('ThumbTex'), archive) }
}
