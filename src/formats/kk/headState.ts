import type { ByteSource } from '../../io/source'
import { readCardEnvelope } from './index'
import { PackedReader } from './pack'
import { pngEnd } from './png'
import { readSystemFlags } from './systemSettings'

export interface HeadState {
  readonly blushEnabled: boolean
  readonly blushRate: number
  readonly faceLiquid: number
  readonly tears: number
}

/** Snapshot the status used by the high-poly head separately from the face
 * preset. A preset changes neither the status block nor the system switch. */
export async function readMakerHeadState(
  card: ByteSource,
  config: ByteSource,
  signal?: AbortSignal,
): Promise<HeadState> {
  const { edition, blocks } = await readCardEnvelope(card, await pngEnd(card, signal), signal)
  const status = blocks.find((b) => b.name === 'Status')
  if (
    (edition !== 'KK' && edition !== 'KK SP') ||
    status?.formatVersion !== '0.0.0' ||
    status.length > 1024 * 1024
  )
    throw new Error('Unsupported Maker head status')
  const r = new PackedReader(await card.read(status.offset, status.length, signal), status.offset)
  let version: string | undefined
  let blushRate: number | undefined
  let faceLiquid: number | undefined
  let tears: number | undefined
  r.map((key) => {
    if (key === 'version') version = r.string()
    else if (key === 'hohoAkaRate') blushRate = r.float()
    else if (key === 'tearsLv') tears = r.natural()
    else if (key === 'siruLv') {
      const levels = r.binary()
      if (levels.length !== 5) r.fail('Invalid Maker liquid levels')
      faceLiquid = levels[0]
    } else r.skip()
  })
  r.finish()
  if (
    version !== '0.0.0' ||
    blushRate === undefined ||
    faceLiquid === undefined ||
    tears === undefined ||
    tears > 3
  )
    throw new Error('Invalid Maker head status')
  const flags = await readSystemFlags(config, ['hohoAka'], signal)
  return { blushEnabled: flags.get('hohoAka') ?? false, blushRate, faceLiquid, tears }
}
