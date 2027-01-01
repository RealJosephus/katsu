import { expect, it } from 'vitest'
import { readKKProfile } from '../../src/assets/kkProfile'
import { readPluginList } from '../../src/formats/kk/pluginList'

const plugin = {
  GUID: 'com.bepis.bepinex.sliderunlocker',
  Name: 'Slider Unlocker',
  Version: '18.2',
  Path: 'BepInEx\\plugins\\editor\\SliderUnlocker.dll',
}

function input(path: string, text: string) {
  return { path, file: new File([text], path.replaceAll('\\', '/').split('/').at(-1)!) }
}
const list = (entry = plugin) => input('BepInEx/Koikatu_PluginList.json', JSON.stringify([entry]))
const file = input(plugin.Path, 'test')
it('applies Force High Poly defaults and checks the host, version, path and section', async () => {
  const entry = {
    GUID: 'com.deathweasel.bepinex.forcehighpoly',
    Name: 'Force High Poly',
    Version: '1.2.2',
    Path: 'BepInEx/plugins/KK_ForceHighPoly.dll',
  }
  const dll = input(entry.Path, 'test')
  const path = 'BepInEx/config/' + entry.GUID + '.cfg'
  const cfg = input(path, '[Other]\nHigh poly mode = true\n[Config]\nHigh poly mode = False')
  const files = [list(entry), dll]
  expect((await readKKProfile('Koikatu', files)).forceHighPoly).toBe(true)
  expect((await readKKProfile('Koikatu', [...files, cfg])).forceHighPoly).toBe(false)
  for (const inputs of [
    [list(entry), cfg],
    [list({ ...entry, Version: '1.2.1' }), dll],
    [...files, cfg, cfg],
  ]) {
    const profile = await readKKProfile('Koikatu', inputs)
    expect(profile.forceHighPoly).toBeUndefined()
    expect(profile.issues).toHaveLength(1)
  }
  const studio = input('BepInEx/CharaStudio_PluginList.json', JSON.stringify([entry]))
  expect((await readKKProfile('CharaStudio', [studio, dll])).forceHighPoly).toBeUndefined()
  for (const setting of ['0', 'false\nHigh poly mode = true']) {
    const invalid = input(path, '[Config]\nHigh poly mode = ' + setting)
    await expect(readKKProfile('Koikatu', [...files, invalid])).rejects.toThrow('Force High Poly')
  }
})

it('routes sidebar scroll events only for the verified Maker API profile', async () => {
  const api = {
    Name: 'Modding API',
    GUID: 'marco.kkapi',
    Version: '1.36.0.1',
    Path: 'BepInEx/plugins/KKAPI.dll',
  }
  const dll = input(api.Path, 'test')
  expect((await readKKProfile('Koikatu', [list(api), dll])).sidebarScroll).toBe(true)
  for (const files of [[list(api)], [list({ ...api, Version: '1.36' }), dll], [list(), file]]) {
    expect((await readKKProfile('Koikatu', files)).sidebarScroll).toBeUndefined()
  }
})
const config = input(
  'BepInEx/config/' + plugin.GUID + '.cfg',
  '[Slider Limits]\nMinimum slider value = -150\nMaximum slider value = 225',
)

it('separates library presence, host records and supported configuration without reading assembly content', async () => {
  const studio = input('BepInEx/CharaStudio_PluginList.json', JSON.stringify([plugin]))
  const inputs = [file, config, studio, list()]
  file.file.arrayBuffer = async () => {
    throw new Error('Unexpected assembly read')
  }
  const maker = await readKKProfile('Koikatu', inputs)
  expect(maker.sliderUnlocker).toEqual({ minimum: -1.5, maximum: 2.25 })
  expect(maker.issues).toEqual([])
  expect(maker.plugins.get(plugin.GUID)?.path).toBe('BepInEx/plugins/editor/SliderUnlocker.dll')
  const other = await readKKProfile('CharaStudio', inputs)
  expect(other.plugins.size).toBe(1)
  expect(other.sliderUnlocker).toBeUndefined()
  await expect(readKKProfile('Koikatu', [studio, config])).rejects.toThrow('list')
  const signal = AbortSignal.abort()
  await expect(readKKProfile('Koikatu', inputs, signal)).rejects.toBe(signal.reason)
})

it('does not silently activate stale, conflicting or unknown plugin records', async () => {
  for (const [reason, files] of [
    ['missing', [list(), config]],
    ['ambiguous', [list(), file, input(plugin.Path.toLowerCase(), 'test')]],
    ['ambiguous', [list(), file, config, config]],
    ['version', [list({ ...plugin, Version: '1.0' }), file, config]],
  ] as const) {
    const result = await readKKProfile('Koikatu', files)
    expect(result.issues).toEqual([{ guid: plugin.GUID, reason }])
    expect(result.sliderUnlocker).toBeUndefined()
  }
  expect(() => readPluginList(JSON.stringify([plugin, plugin]))).toThrow('Ambiguous')
  for (const Path of [
    'C:/a.dll',
    '../x.dll',
    'BepInEx/plugins/../other.dll',
    'BepInEx/plugins/file.txt',
  ]) {
    expect(() => readPluginList(JSON.stringify([{ ...plugin, Path }]))).toThrow()
  }
})

it('combines the two Maker adapters without enabling them for Studio or ambiguous configs', async () => {
  const entry = {
    GUID: 'kokaiinum.KKExpandMaleMaker',
    Name: 'Expand Male Maker',
    Version: '1.1',
    Path: 'BepInEx/plugins/KK_ExpandMaleMaker.dll',
  }
  const files = [
    file,
    config,
    input(entry.Path, 'test'),
    input('BepInEx/Koikatu_PluginList.json', JSON.stringify([plugin, entry])),
  ]
  const cfg = (text: string) => input('BepInEx/config/' + entry.GUID + '.cfg', text)
  const base = await readKKProfile('Koikatu', files)
  expect(base.expandMaleMaker).toEqual({ height: true, underhair: true, compatibility: true })
  const custom = await readKKProfile('Koikatu', [
    ...files,
    cfg(
      '[Other]\nEdit Male Height = true\n[Config]\nEdit Male Height = False\nCompatability Mode = false',
    ),
  ])
  expect(custom.expandMaleMaker).toEqual({ height: false, underhair: true, compatibility: false })
  expect(custom.sliderUnlocker).toEqual({ minimum: -1.5, maximum: 2.25 })
  await expect(
    readKKProfile('Koikatu', [...files, cfg('[Config]\nEdit Male Underhair = 1')]),
  ).rejects.toThrow('Invalid')
  const duplicate = await readKKProfile('Koikatu', [...files, cfg(''), cfg('')])
  expect(duplicate.issues).toEqual([{ guid: entry.GUID, reason: 'ambiguous' }])
  expect(duplicate.expandMaleMaker).toBeUndefined()
  expect(duplicate.sliderUnlocker).toEqual(base.sliderUnlocker)
  const studio = await readKKProfile('CharaStudio', [
    ...files,
    input('BepInEx/CharaStudio_PluginList.json', JSON.stringify([entry])),
  ])
  expect(studio.expandMaleMaker).toBeUndefined()
})

it('loads configured SliderHighlight colors only on a compatible Maker installation', async () => {
  const entry = (id: string, version: string) => ({
    GUID: id,
    Name: id,
    Version: version,
    Path: 'BepInEx/plugins/' + id + '.dll',
  })
  const hover = entry('SliderHighlight', '2.1.1.1')
  const abmx = entry('KKABMX.Core', '4.4.6.1')
  const api = entry('marco.kkapi', '1.36.0.1')
  const check = (items: (typeof hover)[], cfg?: string) =>
    readKKProfile('Koikatu', [
      input('BepInEx/Koikatu_PluginList.json', JSON.stringify(items)),
      ...items.map((p) => input(p.Path, 'test')),
      ...(cfg ? [input('BepInEx/config/SliderHighlight.cfg', cfg)] : []),
    ])
  const base = await check([api, abmx, hover])
  expect(base.sliderHighlight).toEqual({ enabled: true, color: [0, 1, 1, 1] })
  expect(base.issues).toEqual([])
  for (const record of [
    [hover],
    [hover, api],
    [hover, api, entry(abmx.GUID, '4.4.3')],
    [hover, abmx, entry(api.GUID, '1.2.10')],
  ]) {
    const missing = await check(record)
    expect(missing.sliderHighlight).toBeUndefined()
    expect(missing.issues).toEqual([{ guid: hover.GUID, reason: 'dependency' }])
  }
  const ok = await check(
    [hover, api, abmx],
    '[Maker Highlights]\nColor = ff00807f\nSlider Highlights = false',
  )
  expect(ok.sliderHighlight).toEqual({ enabled: false, color: [1, 0, 128 / 255, 127 / 255] })
  await expect(check([hover, api, abmx], '[Maker Highlights]\nColor = 1234567')).rejects.toThrow(
    'Invalid',
  )
  await expect(
    check([hover, api, abmx], '[Maker Highlights]\nColor = ff00807f\nColor = ffffffff'),
  ).rejects.toThrow('Duplicate')
})
