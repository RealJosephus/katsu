import type { ByteSource } from '../../io/source'
import { readSystemFlags } from './systemSettings'

export interface ForegroundSettings {
  readonly eyes: boolean
  readonly brows: boolean
}

export async function readForegroundSettings(
  source: ByteSource,
  signal?: AbortSignal,
): Promise<ForegroundSettings> {
  const flags = await readSystemFlags(source, ['ForegroundEyes', 'ForegroundEyebrow'], signal)
  return {
    eyes: flags.get('ForegroundEyes') ?? false,
    brows: flags.get('ForegroundEyebrow') ?? false,
  }
}
