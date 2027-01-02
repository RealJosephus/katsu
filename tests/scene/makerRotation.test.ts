import { expect, test } from 'vitest'
import { makerBodyTilt } from '../../src/scene/makerRotation'

test('pitch and yaw preserve the binary32 transform write across a full turn', () => {
  expect(makerBodyTilt(12.125, 357.875)).toEqual([
    -0.10559509694576263, 0.018439341336488724, -0.0019583916291594505, -0.9942363500595093,
  ])
  expect(makerBodyTilt(354, 32)).toEqual([
    0.05030864104628563, -0.2752596437931061, -0.014425771310925484, -0.9599443674087524,
  ])
  const [x, y, z, w] = makerBodyTilt(354, -32)
  expect(makerBodyTilt(354, 32)).toEqual([x, -y, -z, w])
})
test('unrepresentable body angles cannot introduce a non-finite rotation', () => {
  expect(() => makerBodyTilt(1e40)).toThrow('rotation')
  expect(() => makerBodyTilt(0, NaN)).toThrow('rotation')
})
