import { words } from './archive'
import { treeBuilder } from './linkedBundle'
import { lineFixture } from './lineFixture'
import { prefabFixture } from './prefabFixture'
import { child, parent, renderer, second } from './rigFixture'
import { floats, label, pointer } from './sceneFixture'

type Layout = 'options' | 'sleeves' | 'accessory' | 'outline' | 'hair' | 'implant' | 'other'

interface Controller {
  layout: Layout
  line?: true | 'owner' | 'material' | 'gradient'
  assembly?: string
  namespace?: string
  owner?: bigint
  script?: bigint
  table?: bigint
  target?: bigint
  implantSource?: bigint
  option?: bigint
  secondOption?: bigint[]
  separateSleeves?: boolean
  enabled?: number
  malformed?: 'vector' | 'flag' | 'color' | 'extra' | 'duplicate'
}

export const controllerId = -9100000000000001n

/** Build independent v17 behaviour trees, including the per-type script table. */
export function controllerFixture(...specs: Controller[]) {
  return prefabFixture(undefined, ({ classes, objects }) => {
    const script = treeBuilder()
    script.field(0, 'MonoScript', 'Base')
    for (const key of ['m_Name', 'm_ClassName', 'm_Namespace', 'm_AssemblyName'])
      script.string(1, key)
    const scriptType =
      classes.push(
        Buffer.concat([words(115), Buffer.of(0, 255, 255), Buffer.alloc(16), script.build()]),
      ) - 1

    const ids: bigint[] = []
    const scripts: bigint[] = []
    for (const [i, spec] of specs.entries()) {
      const { layout, malformed } = spec
      const id = controllerId - BigInt(i)
      const scriptId = -id
      ids.push(id)
      scripts.push(spec.table ?? spec.script ?? scriptId)
      const implant = layout === 'implant'
      const clothes = layout === 'options' || layout === 'sleeves'
      const name = clothes
        ? 'ChaClothesComponent'
        : implant
          ? 'BoneImplantProcess'
          : layout === 'hair'
            ? 'ChaCustomHairComponent'
            : layout === 'other'
              ? 'Custom'
              : 'ChaAccessoryComponent'
      objects.push({
        id: scriptId,
        index: scriptType,
        data: Buffer.concat([
          label('Unrelated'),
          label(name),
          label(spec.namespace ?? (implant ? 'ModBoneImplantor' : '')),
          label(spec.assembly ?? (implant ? 'ModBoneImplantor.dll' : 'Assembly-CSharp.dll')),
        ]),
      })
      const { field, string, build } = treeBuilder()
      const data: Buffer[] = []
      function ref(key: string, type: string, value: bigint, level = 1) {
        field(level, 'PPtr<' + type + '>', key, 12)
        field(level + 1, 'int', 'm_FileID', 4)
        field(level + 1, 'SInt64', 'm_PathID', 8)
        data.push(pointer(value))
      }
      function array(key: string, count: number) {
        field(1, 'vector', key)
        field(2, 'Array', 'Array')
        field(3, 'int', 'size', 4)
        data.push(words(count))
      }
      function links(key: string, values: bigint[], type = '$Renderer') {
        array(key, values.length)
        ref('data', type, values[0] ?? 0n, 3)
        if (values.length === 0) data.pop()
        else data.push(...values.slice(1).map(pointer))
      }
      function flag(key: string, value: number) {
        field(1, 'UInt8', key, 1, true)
        data.push(words(value))
      }
      function color(key: string, level = 1) {
        field(level, 'ColorRGBA', key, 16)
        for (const k of 'rgba') field(level + 1, 'float', k, 4)
        data.push(floats(malformed === 'color' ? NaN : 0.25, 0.5, -1, 1))
      }
      field(0, 'MonoBehaviour', 'Base')
      ref('m_GameObject', 'GameObject', spec.owner ?? 1n)
      flag('m_Enabled', spec.enabled ?? 1)
      ref('m_Script', 'MonoScript', spec.script ?? scriptId)
      string(1, 'm_Name')
      data.push(label(''))
      if (clothes) {
        links('rendNormal01', [spec.target ?? renderer, 0n, 23n, renderer])
        links('rendNormal02', [second])
        if (layout === 'sleeves') links('rendNormal03', [23n])
        for (const k of [1, 2, 3]) flag('useColorN0' + k, k === 1 ? 1 : 0)
        links('rendAlpha01', [second])
        links('rendAlpha02', [], malformed === 'vector' ? '$GameObject' : '$Renderer')
        for (const k of [1, 2, 3]) flag('useColorA0' + k, malformed === 'flag' ? 2 : 1)
        ref('rendAccessory', '$Renderer', 0n)
        for (const k of [1, 2]) {
          ref('rendEmblem0' + k, '$Renderer', k === 1 ? 23n : 0n)
          if (layout === 'sleeves') links('exRendEmblem0' + k, [renderer])
        }
        for (const k of [1, 2, 3]) color('defMainColor0' + k)
        color('defAccessoryColor')
        links('objOpt01', spec.separateSleeves ? [] : [spec.option ?? 2n, 0n], '$GameObject')
        links('objOpt02', spec.secondOption ?? [1n, 2n], '$GameObject')
        if (layout === 'sleeves') {
          links('objSleeves01', [1n], '$GameObject')
          links('objSleeves02', [2n], '$GameObject')
          links('objSleeves03', spec.separateSleeves ? [] : [1n, 2n], '$GameObject')
        } else {
          flag('useOpt01', 0)
          flag('useOpt02', 1)
        }
      } else if (implant) {
        ref('trfSrc', '$Transform', spec.implantSource ?? parent)
        ref('trfDst', '$Transform', spec.target ?? child)
      } else if (layout === 'hair') {
        links('rendHair', [renderer])
        links('rendAccessory', [23n])
        links('trfLength', [child], '$Transform')
        array('baseLength', 1)
        field(3, 'float', 'data', 4)
        data.push(floats(0.125))
        for (const key of ['addLength', 'lengthRate']) {
          field(1, 'float', key, 4)
          data.push(floats(-0.25))
        }
        array('acsDefColor', 1)
        color('data', 3)
      } else if (layout !== 'other') {
        if (spec.line) {
          const line = lineFixture(spec.line === true ? undefined : spec.line)
          const id = 120n + BigInt(i)
          objects.push({ id, index: classes.push(line.type) - 1, data: line.data })
          ids.push(id)
          links('rendNormal', [id, second])
        } else links('rendNormal', [23n, second])
        for (const k of [1, 2, 3]) {
          flag('useColor0' + k, k % 2)
          color('defColor0' + k)
        }
        links('rendAlpha', [renderer])
        color('defColor04')
        links('rendHair', [])
        if (layout === 'outline') flag('noOutline', 1)
      }
      if (!implant && layout !== 'other') {
        for (const key of ['initialize', 'setcolor']) {
          field(1, 'int', key, 4)
          data.push(words(0))
        }
      }
      if (malformed === 'extra') flag('other', 0)
      if (malformed === 'duplicate') ref('rendAccessory', '$Renderer', renderer)
      const index =
        classes.push(Buffer.concat([words(114), Buffer.of(0, i, 0), Buffer.alloc(32), build()])) - 1
      objects.push({ id, index, data: Buffer.concat(data) })
    }
    const root = objects.find((o) => o.id === 1n)!
    root.data = Buffer.concat([
      words(ids.length + 4),
      root.data.subarray(4, 40),
      pointer(0n),
      ...ids.map(pointer),
      root.data.subarray(40),
    ])
    return scripts
  })
}
