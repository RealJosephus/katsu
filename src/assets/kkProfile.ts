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
  readonly issues: readonly { guid: string; reason: 'missing' | 'ambiguous' | 'version' }[]
}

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
  const plugin = plugins.get(unlocker)
  if (host === 'Koikatu' && plugin?.location === 'present') {
    const config = lookup.get('bepinex/config/' + unlocker + '.cfg')
    if (plugin.version !== '18.2') issues.push({ guid: unlocker, reason: 'version' })
    else if (config === null) issues.push({ guid: unlocker, reason: 'ambiguous' })
    else {
      const limits = readSliderLimits(config ? await metadata(config, signal) : '')
      return { host, plugins, issues, sliderUnlocker: limits }
    }
  }
  return { host, plugins, issues }
}
