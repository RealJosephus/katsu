import { it, expect } from 'vitest'
import { catalog, families, register } from './fixtures/catalog'

it.each(families)('requires exactly one complete %s baseline', (family) => {
  const item = catalog.find((entry) => entry.family === family)!
  expect(() => register(catalog.filter((entry) => entry !== item))).toThrow(family)
  expect(() => register([...catalog, item])).toThrow(family)
  expect(() =>
    register(catalog.map((entry) => (entry === item ? { ...entry, units: ' ' } : entry))),
  ).toThrow(family)
})
