import { assertOrigin, type ByteSource } from '../io/source'
import type { AnimatorState } from './animator'
import { readObjectFields, type ObjectFields } from './objectFields'
import type { SerializedFile } from './serialized'

export interface StreamKey {
  readonly time: number
  /** Coefficients in descending powers of seconds from this key. */
  readonly a: number
  readonly b: number
  readonly c: number
  readonly d: number
}

export interface ClipBinding {
  readonly path: string
  readonly hash: number
  readonly channel: 'position' | 'rotation' | 'scale'
  readonly offset: number
}

// Word order has already been decoded from the serialized file. Reinterpret the
// bits directly so the infinity sentinel is never rounded or converted to JSON.
export function streamedCurves(data: Uint32Array, count: number) {
  if (!Number.isSafeInteger(count) || count < 0 || count > 16384)
    throw new Error('Invalid streamed curve count')
  const curves: StreamKey[][] = Array.from({ length: count }, () => [])
  const values = new Float32Array(data.buffer, data.byteOffset, data.length)
  let i = 0
  let last = -Infinity
  while (i < data.length) {
    const time = values[i++]!
    const n = data[i++]!
    if (!(time > last) || n === undefined || n > count || n * 5 > data.length - i)
      throw new Error('Invalid streamed frame at word ' + (i - 2))
    if (time === Infinity) {
      if (n || i !== data.length || curves.some((c) => !c.length))
        throw new Error('Invalid streamed terminator')
      return curves
    }
    for (let j = 0; j < n; j++) {
      const index = data[i++]!
      const curve = curves[index]
      const a = values[i++]!,
        b = values[i++]!,
        c = values[i++]!,
        d = values[i++]!
      if (!curve || curve.at(-1)?.time === time || ![a, b, c, d].every(Number.isFinite))
        throw new Error('Invalid streamed key at word ' + (i - 5))
      curve.push({ time, a, b, c, d })
    }
    last = time
  }
  throw new Error('Missing streamed terminator')
}

function bindings(f: ObjectFields, paths: ReadonlyMap<number, string>, size: number) {
  const root = 'm_ClipBindingConstant.genericBindings'
  const result: ClipBinding[] = []
  const seen = new Set<string>()
  const count = f.count(root)
  const scripts = new Map(f.links.pointers.map((p) => [p.field, p]))
  let offset = 0
  for (let i = 0; i < count; i++) {
    const field = root + '[' + i + '].'
    const hash = f.uint(field + 'path')
    const path = paths.get(hash)
    const attribute = f.uint(field + 'attribute')
    const channel =
      attribute === 1 ? 'position' : attribute === 2 ? 'rotation' : attribute === 3 ? 'scale' : null
    const script = scripts.get(field + 'script')
    if (path === undefined) throw new Error('Unknown Avatar path ' + hash)
    if (
      !channel ||
      f.int(field + 'typeID') !== 4 ||
      f.flag(field + 'customType', 'UInt8') ||
      f.flag(field + 'isPPtrCurve', 'UInt8') ||
      script?.kind !== 'null' ||
      script.type !== 'PPtr<Object>'
    )
      throw new Error('Unsupported Transform binding ' + i)
    const key = channel + '/' + path
    if (seen.has(key)) throw new Error('Duplicate animation target ' + key)
    seen.add(key)
    result.push({ path, hash, channel, offset })
    offset += channel === 'rotation' ? 4 : 3
  }
  if (!size || size !== offset) throw new Error('Animation binding and curve counts disagree')
  return result
}

/** Decode the runtime Transform clip, preserving Unity's streamed, dense, then
 * constant channel order. Reject other motion domains before returning a pose. */
export async function readTransformClip(
  source: ByteSource,
  file: SerializedFile,
  state: Pick<AnimatorState, 'clipId' | 'paths' | 'range' | 'loop'>,
  signal?: AbortSignal,
) {
  assertOrigin(source, state.range)
  const record = file.objects.get(state.clipId)
  const type = record && file.types[record.typeIndex]
  if (record?.classId !== 74 || type?.classId !== 74 || type.nodes?.[0]?.type !== 'AnimationClip')
    throw new Error('Expected AnimationClip at PathID ' + state.clipId)
  const f = await readObjectFields(source, file, state.clipId, signal)
  const m = 'm_MuscleClip.'
  const clip = m + 'm_Clip.data.'
  const d = clip + 'm_DenseClip.'
  const start = f.float(m + 'm_StartTime')
  const end = f.float(m + 'm_StopTime')
  const loop = f.flag(m + 'm_LoopTime')
  if (
    !(end > start) ||
    f.flag('m_Legacy') ||
    f.flag('m_Compressed') ||
    loop !== state.loop ||
    f.flag(m + 'm_LoopBlend') ||
    f.flag(m + 'm_Mirror') ||
    f.float(m + 'm_CycleOffset') ||
    f.count('m_ClipBindingConstant.pptrCurveMapping') ||
    f.count('m_Events')
  )
    throw new Error('Unsupported Transform clip at ' + state.clipId)
  const dense = {
    start: f.float(d + 'm_BeginTime'),
    frames: f.int(d + 'm_FrameCount'),
    count: f.uint(d + 'm_CurveCount'),
    rate: f.float(d + 'm_SampleRate'),
    values: f.floats(d + 'm_SampleArray'),
  }
  if (
    dense.frames < 0 ||
    dense.frames * dense.count !== dense.values.length ||
    (dense.count &&
      (dense.rate <= 0 ||
        dense.start > start ||
        (end - dense.start) * dense.rate > dense.frames - 1 + 1e-4))
  )
    throw new Error('Invalid dense animation extent')
  const constant = f.floats(clip + 'm_ConstantClip.data')
  const stream = streamedCurves(
    f.words(clip + 'm_StreamedClip.data'),
    f.uint(clip + 'm_StreamedClip.curveCount'),
  )
  if (stream.some((keys) => keys[0]!.time > start)) throw new Error('Missing initial streamed key')
  return {
    id: state.clipId,
    range: f.links.range,
    name: f.links.name,
    start,
    end,
    loop,
    dense,
    constant,
    stream,
    bindings: bindings(f, state.paths, stream.length + dense.count + constant.length),
  }
}

export type TransformClip = Awaited<ReturnType<typeof readTransformClip>>
