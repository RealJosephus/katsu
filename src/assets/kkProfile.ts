import { readMakerCam, type MakerCam } from '../formats/kk/makerCam'
import { readSliderHighlight, type SliderHighlight } from '../formats/kk/sliderHighlight'
import { readExpandMaleMaker, type ExpandMaleMaker } from '../formats/kk/expandMaleMaker'
import { readForceHighPoly } from '../formats/kk/forceHighPoly'
import type { PackageInput } from './catalog'
import { libraryPath, readPluginList, type PluginRecord } from '../formats/kk/pluginList'
import { readSliderLimits, type SliderLimits } from '../formats/kk/sliderUnlocker'

export type PluginHost = 'Koikatu' | 'CharaStudio'
export interface HostPlugin extends PluginRecord {
  readonly location: 'present' | 'missing' | 'ambiguous'
}

export interface KKProfile {
  readonly host: PluginHost
  readonly plugins: ReadonlyMap<string, HostPlugin>
  readonly sliderUnlocker?: SliderLimits
  readonly sidebarScroll?: true
  readonly makerCam?: MakerCam
  readonly sliderHighlight?: SliderHighlight
  readonly expandMaleMaker?: ExpandMaleMaker
  readonly forceHighPoly?: boolean
  readonly issues: readonly {
    guid: string
    reason: 'missing' | 'ambiguous' | 'version' | 'dependency'
  }[]
}

function installed(plugin: HostPlugin | undefined, minimum: readonly number[]) {
  if (plugin?.location !== 'present' || !/^\d+(?:\.\d+){1,3}$/.test(plugin.version)) return false
  const parts = plugin.version.split('.').map(Number)
  for (const [index, value] of minimum.entries()) {
    const n = parts[index] ?? 0
    if (n !== value) return n > value
  }
  return true
}

const highlight = 'SliderHighlight'
const expansion = 'kokaiinum.KKExpandMaleMaker'
const unlocker = 'com.bepis.bepinex.sliderunlocker'

async function metadata(file: File, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (file.size > 2 * 1024 * 1024) throw new RangeError('KK profile metadata is too large')
  const bytes = await file.arrayBuffer()
  signal?.throwIfAborted()
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
}

/** Index paths relative to one selected installation. Only the selected host
 * list and known configuration files are read. Assembly bytes never enter the
 * adapter, and duplicate aliases are not resolved by directory order. */
export async function readKKProfile(
  host: PluginHost,
  files: readonly PackageInput[],
  signal?: AbortSignal,
): Promise<KKProfile> {
  signal?.throwIfAborted()
  const lookup = new Map<string, File | null>()
  for (const { path, file } of files) {
    const normalized = libraryPath(path)
    const key = normalized.toLowerCase()
    if (!key.startsWith('bepinex/')) continue
    if (key.split('/').at(-1) !== file.name.toLowerCase())
      throw new Error('Mismatched KK library file')
    lookup.set(key, lookup.has(key) ? null : file)
  }
  const input = lookup.get('bepinex/' + host.toLowerCase() + '_pluginlist.json')
  if (!input) throw new Error('Missing or ambiguous KK plugin list for ' + host)
  const entries = readPluginList(await metadata(input, signal))
  const plugins = new Map<string, HostPlugin>()
  const issues: KKProfile['issues'][number][] = []
  for (const [guid, entry] of entries) {
    const file = lookup.get(entry.path.toLowerCase())
    const location = file === null ? 'ambiguous' : file?.size ? 'present' : 'missing'
    plugins.set(guid, { ...entry, location })
    if (location !== 'present') issues.push({ guid, reason: location })
  }
  async function settings(guid: string, version: string) {
    const plugin = plugins.get(guid)
    if (host !== 'Koikatu' || plugin?.location !== 'present') return
    const config = lookup.get('bepinex/config/' + guid.toLowerCase() + '.cfg')
    if (plugin.version !== version) issues.push({ guid, reason: 'version' })
    else if (config === null) issues.push({ guid, reason: 'ambiguous' })
    else return config ? metadata(config, signal) : ''
  }
  const camera = await settings('MakerCam', '1.0.0.4')
  let makerCam: MakerCam | undefined
  if (camera !== undefined) {
    const json = lookup.get('bepinex/config/makercam.json')
    // JetPack drops its Maker instance if companion modules are missing.
    // The host may list MakerCam even if its loading event could not run.
    if (
      !installed(plugins.get('madevil.JetPack'), [2, 7, 1, 9]) ||
      !installed(plugins.get('marco.kkapi'), [1, 36, 0, 1]) ||
      !installed(plugins.get('com.deathweasel.bepinex.materialeditor'), [3, 1, 24, 1]) ||
      !installed(plugins.get('com.joan6694.illusionplugins.moreaccessories'), [1, 1, 0, 6]) ||
      !['madevil.kk.LaunchPad', 'madevil.kk.PlusPack.MoreOutfits', 'madevil.kk.wtf'].every(
        (id) => plugins.get(id)?.location === 'present',
      )
    ) {
      issues.push({ guid: 'MakerCam', reason: 'dependency' })
    } else if (json === null) issues.push({ guid: 'MakerCam', reason: 'ambiguous' })
    else makerCam = readMakerCam(camera, json ? await metadata(json, signal) : undefined)
  }
  const limits = await settings(unlocker, '18.2')
  const api = plugins.get('marco.kkapi')
  const sidebarScroll =
    host === 'Koikatu' && api?.location === 'present' && api.version === '1.36.0.1'
  const male = await settings(expansion, '1.1')
  const detail = await settings('com.deathweasel.bepinex.forcehighpoly', '1.2.2')
  let hover = await settings(highlight, '2.1.1.1')
  if (
    hover !== undefined &&
    (!installed(plugins.get('KKABMX.Core'), [4, 4, 4]) ||
      !installed(plugins.get('marco.kkapi'), [1, 20, 2]))
  ) {
    issues.push({ guid: highlight, reason: 'dependency' })
    hover = undefined
  }
  return {
    host,
    plugins,
    issues,
    ...(sidebarScroll && { sidebarScroll: true as const }),
    ...(makerCam && { makerCam }),
    ...(hover !== undefined && { sliderHighlight: readSliderHighlight(hover) }),
    ...(limits !== undefined && { sliderUnlocker: readSliderLimits(limits) }),
    ...(male !== undefined && { expandMaleMaker: readExpandMaleMaker(male) }),
    ...(detail !== undefined && { forceHighPoly: readForceHighPoly(detail) }),
  }
}
