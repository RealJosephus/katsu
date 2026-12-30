import { expect, it } from 'vitest'
import { readKKProfile } from '../../src/assets/kkProfile'
import {
  editMakerCam,
  makerCamView,
  readMakerCam,
  writeMakerShots,
} from '../../src/formats/kk/makerCam'
import { initialMakerCamera as camera, makerClip } from '../../src/scene/makerCamera'

it('separates camera window preferences from unrelated configuration', () => {
  const text = [
    '[Other]',
    'Camera Count = 10',
    '[Maker]',
    'Enabled On Maker Start = false',
    'Config Window Startup X = -22.5',
    'Config Window Startup Y = 77',
    'Config Window Resolution Adjust = true',
    'Drag Pass Mode = true',
    'Camera Count = 1',
    'Startup Camera = 0',
    'Swap Buttons = true',
    'Hide on Cover Capture = false',
  ].join('\r\n')
  expect(readMakerCam(text)).toEqual({
    enabled: false,
    x: -22.5,
    y: 77,
    scaled: true,
    passThrough: true,
    count: 1,
    startup: 0,
    swap: true,
    hideOnCapture: false,
    saved: [],
  })
  for (const entry of [
    'Camera Count = 11',
    'Camera Count = 0',
    'Config Window Startup X = NaN',
    'Startup Camera = 10',
    'Swap Buttons = no',
  ]) {
    expect(() => readMakerCam('[Maker]\n' + entry)).toThrow()
  }
  expect(() => readMakerCam(text + '\nCamera Count = 2')).toThrow('Duplicate')
})

it('recalls fresh slots and keeps hidden on-disk records until the next save', () => {
  const initial = readMakerCam('')
  const view = { ...camera, pitch: -35, yaw: 320, distance: 1.75 }
  expect(makerCamView(initial, 0, camera)).toMatchObject({
    target: [0, 0, 0],
    pitch: 0,
    yaw: 0,
    distance: 0,
    fov: 23,
  })
  const saved = editMakerCam(initial, 2, view)
  const extra = editMakerCam(saved, 'add', camera)
  const shrunk = editMakerCam(extra, 'remove', camera)
  expect(shrunk.count).toBe(5)
  expect(shrunk.saved).toBe(extra.saved)
  expect(shrunk.saved).toHaveLength(6)
  expect(() => makerCamView(shrunk, 5, camera)).toThrow()
  expect(makerCamView(shrunk, 2, camera)).toEqual(view)
  const replaced = editMakerCam(shrunk, 4, camera)
  const text = writeMakerShots(replaced.saved)
  expect(JSON.parse(text)[2]).toMatchObject({
    Rot: { x: -35, y: 320, z: 0 },
    Dir: { x: 0, y: 0, z: -1.75 },
  })
  expect(readMakerCam('', text).saved).toHaveLength(5)
  expect(initial.saved).toEqual([])
  expect(editMakerCam({ ...initial, count: 2 }, 'remove', camera).count).toBe(2)
  expect(editMakerCam({ ...initial, count: 10 }, 'add', camera).count).toBe(10)
  expect(() => editMakerCam(initial, -1, camera)).toThrow()
})

it('rejects invalid records without altering the current view', () => {
  const text = writeMakerShots([camera])
  for (const invalid of [
    'null',
    '[{}]',
    text.replace('"Fov": 23', '"Fov": 0'),
    text.replace('"z": -2.1', '"z": 2.1'),
  ]) {
    expect(() => readMakerCam('', invalid)).toThrow()
  }
})

it('requires a working Maker load chain and ignores the Studio list', async () => {
  const ids = [
    ['MakerCam', '1.0.0.4'],
    ['marco.kkapi', '1.36.0.1'],
    ['madevil.JetPack', '2.7.1.9'],
    ['com.deathweasel.bepinex.materialeditor', '3.1.24.1'],
    ['com.joan6694.illusionplugins.moreaccessories', '1.1.0.6'],
    ['madevil.kk.LaunchPad', '1.0.4.2'],
    ['madevil.kk.wtf', '1.4.1.2'],
    ['madevil.kk.PlusPack.MoreOutfits', '1.2.0.1'],
  ]
  function entry(path: string, content: string) {
    return { path, file: new File([content], path.split('/').at(-1)!) }
  }
  const data = entry('BepInEx/config/MakerCam.json', writeMakerShots([camera]))
  const plugins = ids.map(([GUID, Version], i) => ({
    GUID,
    Version,
    Name: 'Tool',
    Path: 'BepInEx/plugins/' + i + '.dll',
  }))
  function input(list: typeof plugins, host = 'Koikatu') {
    return [
      entry('BepInEx/' + host + '_PluginList.json', JSON.stringify(list)),
      ...list.map((x) => entry(x.Path, 'test')),
      data,
    ]
  }
  const current = await readKKProfile('Koikatu', input(plugins))
  expect(current.issues).toEqual([])
  expect(current.makerCam?.saved[0]?.fov).toBe(23)
  const missing = await readKKProfile('Koikatu', input(plugins.slice(0, -1)))
  expect(missing.makerCam).toBeUndefined()
  expect(missing.issues).toEqual([{ guid: 'MakerCam', reason: 'dependency' }])
  expect((await readKKProfile('Koikatu', [...input(plugins), data])).issues).toEqual([
    { guid: 'MakerCam', reason: 'ambiguous' },
  ])
  expect(
    (await readKKProfile('CharaStudio', input(plugins, 'CharaStudio'))).makerCam,
  ).toBeUndefined()
})

it('reconstructs the same clip transform after a native float32 camera round trip', () => {
  const view = { ...camera, pitch: 12, yaw: 204 }
  const parsed = readMakerCam('', writeMakerShots([view]))
  expect(makerClip(makerCamView(parsed, 0, camera))).toEqual(makerClip(view))
})
