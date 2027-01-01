import { words } from '../assets/archive'
import { treeBuilder } from '../assets/linkedBundle'

type Tree = ReturnType<typeof treeBuilder>
interface Field {
  emit(tree: Tree, level: number, name: string): void
  bytes: Buffer
}
type Group = Record<string, Field>
function wide(id: bigint) {
  const b = Buffer.alloc(8)
  b.writeBigInt64LE(id)
  return b
}
function primitive(type: string, bytes: Buffer, align = false): Field {
  return {
    emit(t, l, name) {
      t.field(l, type, name, bytes.length, align)
    },
    bytes: align ? Buffer.concat([bytes, Buffer.alloc(3)]) : bytes,
  }
}
const uint = (n = 0) => primitive('unsigned int', words(n))
const flag = (on = false, type = 'bool') => primitive(type, Buffer.of(Number(on)), true)
function float(n: number) {
  const bytes = Buffer.alloc(4)
  bytes.writeFloatLE(n)
  return primitive('float', bytes)
}
function text(value: string): Field {
  const b = Buffer.from(value)
  return {
    emit(t, l, name) {
      t.string(l, name)
    },
    bytes: Buffer.concat([words(b.length), b, Buffer.alloc((4 - (b.length % 4)) % 4)]),
  }
}
function group(fields: Group, type = 'Group', size = -1): Field {
  return {
    emit(t, l, name) {
      t.field(l, type, name, size)
      for (const [key, field] of Object.entries(fields)) field.emit(t, l + 1, key)
    },
    bytes: Buffer.concat(Object.values(fields).map((f) => f.bytes)),
  }
}
function ptr(type: string, id: bigint) {
  return group(
    { m_FileID: primitive('int', words(0)), m_PathID: primitive('SInt64', wide(id)) },
    'PPtr<' + type + '>',
    12,
  )
}
function array(items: Field[] = []): Field {
  return {
    emit(t, l, name) {
      t.field(l, 'vector', name)
      t.field(l + 1, 'Array', 'Array')
      t.field(l + 2, 'int', 'size', 4)
      ;(items[0] ?? uint()).emit(t, l + 2, 'data')
    },
    bytes: Buffer.concat([words(items.length), ...items.map((r) => r.bytes)]),
  }
}
const one = (content: Group) => array([group({ data: group(content) })])

export const animationId = -9007199254740997n

/** A v17 controller referencing slot one. Slot zero is deliberately empty. */
export function animatorFile(
  options: {
    owner?: bigint
    slot?: number
    path?: number
    duplicate?: boolean
    frames?: number
    transitions?: boolean
    motion?: boolean
    unassigned?: boolean
    selected?: number
  } = {},
) {
  const node = one({
    m_ChildIndices: array(),
    m_CycleOffset: float(0),
    m_Duration: float(1),
    m_Mirror: flag(),
    m_ClipID: uint(options.slot ?? 1),
  })
  const state = {
    m_NameID: uint(0xfcba35e7),
    m_Speed: float(0.5),
    m_SpeedParamID: uint(),
    m_MirrorParamID: uint(),
    m_CycleOffsetParamID: uint(),
    m_IKOnFeet: flag(),
    m_Mirror: flag(),
    m_Loop: flag(true),
    m_CycleOffset: float(0),
    m_BlendTreeConstantIndexArray: array([primitive('int', words(0))]),
    m_BlendTreeConstantArray: one({ m_NodeArray: node }),
    m_TransitionConstantArray: array(options.transitions ? [uint(2)] : []),
  }
  const states =
    options.selected === undefined
      ? one(state)
      : array([
          group({ data: group({ ...state, m_NameID: uint(123), m_Speed: float(2) }) }),
          group({ data: group(state) }),
        ])
  const controller = group({
    m_StateMachineArray: one({
      m_DefaultState: uint(options.selected),
      m_MotionSetCount: uint(1),
      m_AnyStateTransitionConstantArray: array(),
      m_StateConstantArray: states,
    }),
    m_LayerArray: one({
      m_StateMachineIndex: uint(),
      m_StateMachineMotionSetIndex: uint(),
      m_IKPass: flag(),
      m_SkeletonMask: group({ data: group({ m_Data: array() }) }),
    }),
  })
  const bindings = [1, 2, options.duplicate ? 1 : 3].map((attr) =>
    group({
      path: uint(options.path ?? 456),
      attribute: uint(attr),
      script: ptr('Object', 0n),
      typeID: primitive('int', words(4)),
      customType: flag(false, 'UInt8'),
      isPPtrCurve: flag(false, 'UInt8'),
    }),
  )
  const stream = Buffer.concat([
    float(0).bytes,
    words(3),
    ...[0, 1, 2].flatMap((i) => [words(i), ...[0, 0, i + 1, 2 * i].map((v) => float(v).bytes)]),
    words(0x7f800000, 0),
  ])
  const curves = group({
    m_StreamedClip: group({
      curveCount: uint(3),
      data: array(
        Array.from({ length: stream.length / 4 }, (_, i) => uint(stream.readUInt32LE(4 * i))),
      ),
    }),
    m_DenseClip: group({
      m_FrameCount: primitive('int', words(options.frames ?? 3)),
      m_CurveCount: uint(4),
      m_SampleRate: float(2),
      m_BeginTime: float(0),
      m_SampleArray: array([0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, -1].map(float)),
    }),
    m_ConstantClip: group({ data: array([1, 2, 3].map(float)) }),
  })
  const file: [bigint, number, string, Group][] = [
    [
      10n,
      1,
      'GameObject',
      { m_Component: array([11n, 12n].map((id) => group({ component: ptr('Component', id) }))) },
    ],
    [11n, 4, 'Transform', { m_GameObject: ptr('GameObject', 10n) }],
    [
      12n,
      95,
      'Animator',
      {
        m_GameObject: ptr('GameObject', options.owner ?? 10n),
        m_Avatar: ptr('Avatar', 13n),
        m_Controller: ptr('RuntimeAnimatorController', options.unassigned ? 0n : 14n),
        m_ApplyRootMotion: flag(options.motion),
        m_HasTransformHierarchy: flag(true),
        m_UpdateMode: primitive('int', words(0)),
        m_Enabled: flag(true, 'UInt8'),
      },
    ],
    [
      13n,
      90,
      'Avatar',
      {
        m_TOS: array([
          group({ first: uint(), second: text('') }),
          group({ first: uint(456), second: text('Arm/Tip') }),
        ]),
      },
    ],
    [
      14n,
      91,
      'AnimatorController',
      {
        m_Controller: controller,
        m_AnimationClips: array([ptr('AnimationClip', 0n), ptr('AnimationClip', animationId)]),
      },
    ],
    [
      animationId,
      74,
      'AnimationClip',
      {
        m_Name: text('Lift'),
        m_Legacy: flag(),
        m_Compressed: flag(),
        m_Events: array(),
        m_MuscleClip: group({
          m_StartTime: float(0),
          m_StopTime: float(1),
          m_LoopTime: flag(true),
          m_LoopBlend: flag(),
          m_Mirror: flag(),
          m_CycleOffset: float(0),
          m_Clip: group({ data: curves }),
        }),
        m_ClipBindingConstant: group({
          genericBindings: array(bindings),
          pptrCurveMapping: array(),
        }),
      },
    ],
  ]
  const types: Buffer[] = []
  const records: Buffer[] = []
  const data: Buffer[] = []
  let pos = 0
  for (const [i, [id, classId, name, fields]] of file.entries()) {
    const tree = treeBuilder()
    const value = group(fields, name)
    value.emit(tree, 0, 'Base')
    types.push(words(classId), Buffer.of(0, 255, 255), Buffer.alloc(16), tree.build())
    const padding = (8 - (pos % 8)) % 8
    pos += padding
    data.push(Buffer.alloc(padding), value.bytes)
    records.push(wide(id), words(pos, value.bytes.length, i))
    pos += value.bytes.length
  }
  const header = Buffer.concat([
    Buffer.from('5.6.3f1\0'),
    words(5),
    Buffer.of(1),
    words(file.length),
    ...types,
    words(file.length),
  ])
  const metadata = Buffer.concat([
    header,
    Buffer.alloc((4 - (header.length % 4)) % 4),
    ...records,
    words(0, 0),
    Buffer.of(0),
  ])
  const start = Math.ceil((20 + metadata.length) / 16) * 16
  const b = Buffer.concat([Buffer.alloc(start), ...data])
  b.writeUInt32BE(metadata.length)
  b.writeUInt32BE(b.length, 4)
  b.writeUInt32BE(17, 8)
  b.writeUInt32BE(start, 12)
  metadata.copy(b, 20)
  return b
}
