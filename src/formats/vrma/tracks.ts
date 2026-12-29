import { check, parseGlb, record, table, uint, type Glb, type RecordValue } from '../glb'
import { Metadata } from '../glbMetadata'

export interface ExpressionKey {
  readonly id: string
  readonly label: string
  readonly value: number
  readonly offset: number
}

interface Column {
  accessor: RecordValue
  offset: number
  length: number
  count: number
  type: string
}

interface Track {
  keys: ExpressionKey[]
  output: Column
  splitOutput: boolean
  splitSampler: boolean
  sampler: RecordValue
  samplers: RecordValue[]
  channel: RecordValue
}

const gazeNames = ['lookUp', 'lookDown', 'lookLeft', 'lookRight']
const presets = new Set([
  'happy',
  'angry',
  'sad',
  'relaxed',
  'surprised',
  'aa',
  'ih',
  'ou',
  'ee',
  'oh',
  'blink',
  'blinkLeft',
  'blinkRight',
  'neutral',
  ...gazeNames,
])

function bindings(root: RecordValue) {
  const name = 'VRMC_vrm_animation'
  const ext = record(record(root.extensions, 'extensions')[name], name)
  check(ext.specVersion === '1.0', 'Expected VRMC_vrm_animation 1.0')
  check(
    Array.isArray(root.extensionsUsed) && root.extensionsUsed.includes(name),
    'Missing VRMA extension declaration',
  )
  if (root.extensionsRequired !== undefined) {
    check(
      Array.isArray(root.extensionsRequired) && root.extensionsRequired.every((id) => id === name),
      'Unsupported required extension',
    )
  }
  const nodes = table(root.nodes, 'nodes')
  const bones = new Map<number, string>()
  const expressions = new Map<number, string>()
  const occupied = new Set<number>()
  function bind(key: string, value: unknown) {
    const node = uint(record(value, key).node, key + '.node')
    check(nodes[node] && !occupied.has(node), 'Missing or ambiguous node for ' + key)
    occupied.add(node)
    return node
  }

  if (ext.humanoid !== undefined) {
    const humanoid = record(ext.humanoid, 'humanoid')
    for (const [key, value] of Object.entries(record(humanoid.humanBones, 'humanBones'))) {
      if (key === 'extensions' || key === 'extras') continue
      check(key !== 'leftEye' && key !== 'rightEye', 'Use LookAt for ' + key)
      bones.set(bind(key, value), key)
    }
  }
  const gaze = ext.lookAt === undefined ? undefined : bind('lookAt', ext.lookAt)
  if (ext.expressions !== undefined) {
    const groups = record(ext.expressions, 'expressions')
    for (const kind of ['preset', 'custom']) {
      if (groups[kind] === undefined) continue
      for (const [key, value] of Object.entries(record(groups[kind], kind))) {
        if (key === 'extensions' || key === 'extras') continue
        check(!gazeNames.includes(key), 'Use LookAt for ' + key)
        check(
          key && presets.has(key) === (kind === 'preset'),
          'Invalid ' + kind + ' expression ' + key,
        )
        expressions.set(
          bind(key, value),
          kind === 'preset' ? key.charAt(0).toUpperCase() + key.slice(1) : key,
        )
      }
    }
  }
  return { bones, expressions, gaze, nodes }
}

function increment(counts: Map<number, number>, key: number) {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}

function layout(glb: Glb, metadata: Metadata) {
  const { root } = glb
  const buffer = table(root.buffers, 'buffers')[0]!
  const size = uint(buffer.byteLength, 'buffer length')
  const views = table(root.bufferViews, 'bufferViews')
  const accessors = table(root.accessors, 'accessors')
  const ranges = views.map((view, index) => {
    const path = 'bufferViews[' + index + ']'
    check(view.buffer === 0, 'Expected embedded data at ' + path)
    const start = uint(view.byteOffset === undefined ? 0 : view.byteOffset, path + '.byteOffset')
    const length = uint(view.byteLength, path + '.byteLength')
    check(length && start + length <= size, 'Out-of-bounds ' + path)
    return { start, length, view }
  })

  // Only modify an existing range when every possible consumer is known.
  // Overlapping views, sparse data and opaque references require separate storage.
  const sorted = ranges.toSorted((a, b) => a.start - b.start)
  const exclusive =
    !glb.tail.length &&
    !root.meshes &&
    !root.images &&
    !root.skins &&
    Array.isArray(root.extensionsUsed) &&
    root.extensionsUsed.length === 1 &&
    !metadata.hasOpaqueReferences &&
    Object.keys(record(root.extensions, 'extensions')).length === 1 &&
    sorted.every((v, i) => !i || sorted[i - 1]!.start + sorted[i - 1]!.length <= v.start)
  const viewUsers = new Map<number, number>()
  for (const a of accessors) {
    if (typeof a.bufferView === 'number') increment(viewUsers, a.bufferView)
  }
  const columns = new Map<number, Column>()
  function column(index: number) {
    const cached = columns.get(index)
    if (cached) return cached
    const path = 'accessors[' + index + ']'
    const accessor = accessors[index]
    check(accessor, 'Missing ' + path)
    check(
      accessor.sparse === undefined && accessor.extensions === undefined,
      'Unsupported accessor layout at ' + path,
    )
    const range = ranges[uint(accessor.bufferView, path + '.bufferView')]
    check(range, 'Missing buffer view for ' + path)
    check(
      range.view.byteStride === undefined && range.view.extensions === undefined,
      'Unsupported animation buffer layout at ' + path,
    )
    const count = uint(accessor.count, path + '.count')
    const at = uint(
      accessor.byteOffset === undefined ? 0 : accessor.byteOffset,
      path + '.byteOffset',
    )
    const { type, componentType: component, normalized } = accessor
    check(
      type === 'SCALAR' || type === 'VEC3' || type === 'VEC4',
      'Unsupported animation type at ' + path,
    )
    const floats = component === 5126 && (normalized === undefined || normalized === false)
    const integer =
      component === 5120 || component === 5121 || component === 5122 || component === 5123
    check(
      floats || (integer && type === 'VEC4' && normalized === true),
      'Invalid animation component at ' + path,
    )
    const width = floats ? 4 : component <= 5121 ? 1 : 2
    const components = type === 'SCALAR' ? 1 : type === 'VEC3' ? 3 : 4
    const length = count * width * components
    for (const bound of [accessor.min, accessor.max]) {
      if (bound !== undefined) {
        check(
          Array.isArray(bound) && bound.length === components && bound.every(Number.isFinite),
          'Invalid bounds at ' + path,
        )
      }
    }
    check(
      count && at % width === 0 && range.start % width === 0 && at + length <= range.length,
      'Misaligned or out-of-bounds ' + path,
    )
    const result = {
      accessor,
      offset: glb.binaryOffset + range.start + at,
      length,
      count,
      type,
    }
    columns.set(index, result)
    return result
  }
  return { buffer, views, accessors, exclusive, viewUsers, column }
}

export function inspect(input: Uint8Array | Glb) {
  try {
    return inspectTracks(input instanceof Uint8Array ? parseGlb(input) : input)
  } catch (cause) {
    throw new Error('VRMA: ' + (cause instanceof Error ? cause.message : String(cause)), { cause })
  }
}

function inspectTracks(glb: Glb) {
  const metadata = new Metadata(glb.json, glb.root)
  const { bones, expressions, gaze, nodes } = bindings(glb.root)
  const data = layout(glb, metadata)
  const { binary, binaryOffset } = glb
  const view = new DataView(binary.buffer, binary.byteOffset, binary.length)
  const tracks: Track[] = []
  const users = new Map<number, number>()
  const clips = table(glb.root.animations, 'animations').map((clip, index) => {
    const path = 'animations[' + index + ']'
    const samplers = table(clip.samplers, path + '.samplers')
    const channels = table(clip.channels, path + '.channels')
    const samplerUsers = new Map<number, number>()
    for (const sampler of samplers) {
      increment(users, uint(sampler.input, path + '.input'))
      increment(users, uint(sampler.output, path + '.output'))
    }
    for (const channel of channels)
      increment(samplerUsers, uint(channel.sampler, path + '.sampler'))
    return { samplers, channels, samplerUsers }
  })
  let fieldCount = 0
  for (const [ai, { channels, samplers, samplerUsers }] of clips.entries()) {
    const visited = new Set<string>()
    for (const [ci, channel] of channels.entries()) {
      const prefix = 'animation/' + ai + '/channel/' + ci
      const target = record(channel.target, prefix + '/target')
      const node = uint(target.node, prefix + '/node')
      const name = expressions.get(node)
      const bone = bones.get(node)
      const path = target.path
      check(
        nodes[node] &&
          (path === 'translation' || path === 'rotation' || path === 'scale' || path === 'weights'),
        'Invalid animation target at ' + prefix,
      )
      const key = node + '/' + path
      check(!visited.has(key), 'Duplicate target at ' + prefix)
      visited.add(key)
      if (bone)
        check(
          path === 'rotation' || (bone === 'hips' && path === 'translation'),
          'Unsupported ' + path + ' for ' + bone + ' at ' + prefix,
        )
      if (node === gaze) check(path === 'rotation', 'Expected LookAt rotation at ' + prefix)
      const si = uint(channel.sampler, prefix)
      const sampler = samplers[si]
      check(sampler, 'Missing sampler at ' + prefix)
      const input = data.column(uint(sampler.input, prefix))
      const oi = uint(sampler.output, prefix)
      const output = data.column(oi)
      const mode = sampler.interpolation
      check(
        mode === undefined || mode === 'LINEAR' || mode === 'STEP' || mode === 'CUBICSPLINE',
        'Invalid interpolation at ' + prefix,
      )
      const cubic = mode === 'CUBICSPLINE'
      const count = input.count * (cubic ? 3 : 1)
      check(
        input.type === 'SCALAR' &&
          input.accessor.min &&
          input.accessor.max &&
          (!cubic || input.count >= 2),
        'Invalid time accessor at ' + prefix,
      )
      check(
        path === 'weights'
          ? output.type === 'SCALAR' && output.count % count === 0
          : output.type === (path === 'rotation' ? 'VEC4' : 'VEC3') && output.count === count,
        'Mismatched output at ' + prefix,
      )
      if (!name || path !== 'translation') continue

      fieldCount += input.count
      check(fieldCount <= 250000, 'Expression preview exceeds 250,000 keys')
      const keys: ExpressionKey[] = []
      let previous = -1
      for (let i = 0; i < input.count; i++) {
        const time = view.getFloat32(input.offset - binaryOffset + i * 4, true)
        const offset = output.offset + (cubic ? i * 3 + 1 : i) * 12
        const value = view.getFloat32(offset - binaryOffset, true)
        check(
          time >= 0 && time > previous && Number.isFinite(time),
          'Invalid time at ' + prefix + '/key/' + i,
        )
        check(Number.isFinite(value), 'Non-finite weight at ' + offset)
        previous = time
        keys.push({
          id: prefix + '/key/' + i,
          label: 'Clip ' + (ai + 1) + ' · ' + name + ' · ' + time + ' s',
          value,
          offset,
        })
      }
      const splitSampler = samplerUsers.get(si) !== 1
      const splitOutput =
        splitSampler ||
        !data.exclusive ||
        users.get(oi) !== 1 ||
        data.viewUsers.get(uint(output.accessor.bufferView, prefix)) !== 1
      tracks.push({ keys, output, splitOutput, splitSampler, sampler, samplers, channel })
    }
  }
  return { glb, metadata, data, tracks }
}
