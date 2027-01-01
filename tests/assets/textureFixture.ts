import { words } from './archive'
import { treeBuilder } from './linkedBundle'
import { assembleScene, label, pointer, sceneRecords } from './sceneFixture'

export function bundleDirectory(
  entries: readonly (readonly [string, bigint])[],
  preload?: readonly bigint[],
) {
  const { field, string, build } = treeBuilder()
  field(0, 'AssetBundle', 'Base')
  if (preload) {
    field(1, 'vector', 'm_PreloadTable')
    field(2, 'Array', 'Array')
    field(3, 'int', 'size', 4)
    field(3, 'PPtr<Object>', 'data', 12)
    field(4, 'int', 'm_FileID', 4)
    field(4, 'SInt64', 'm_PathID', 8)
  }
  field(1, 'map', 'm_Container')
  field(2, 'Array', 'Array')
  field(3, 'int', 'size', 4)
  field(3, 'pair', 'data')
  string(4, 'first')
  field(4, 'AssetInfo', 'second')
  if (preload) {
    field(5, 'int', 'preloadIndex', 4)
    field(5, 'int', 'preloadSize', 4)
  }
  field(5, 'PPtr<Object>', 'asset', 12)
  field(6, 'int', 'm_FileID', 4)
  field(6, 'SInt64', 'm_PathID', 8)
  return {
    type: Buffer.concat([words(142), Buffer.of(0, 255, 255), Buffer.alloc(16), build()]),
    data: Buffer.concat([
      ...(preload ? [words(preload.length), ...preload.map(pointer)] : []),
      words(entries.length),
      ...entries.flatMap(([key, id], i) => [
        label(key),
        ...(preload ? [words(0, i === 0 ? preload.length : 0)] : []),
        pointer(id),
      ]),
    ]),
  }
}

type Fault =
  | 'count'
  | 'missing'
  | 'duplicate'
  | 'wrap'
  | 'space'
  | 'format'
  | 'mip'
  | 'dimension'
  | 'size'
  | 'length'
  | 'path'
  | 'external'
  | 'filter'
  | 'aniso'
  | 'anisoOff'
  | 'anisoHigh'
  | 'bias'

export function textureType(aligned: boolean) {
  const { field, string, build } = treeBuilder()
  field(0, 'Texture2D', 'Base')
  string(1, 'm_Name')
  for (const name of [
    'm_Width',
    'm_Height',
    'm_CompleteImageSize',
    'm_TextureFormat',
    'm_MipCount',
    'm_ImageCount',
    'm_TextureDimension',
    'm_ColorSpace',
  ])
    field(1, 'int', name, 4)
  field(1, 'GLTextureSettings', 'm_TextureSettings', 16)
  field(2, 'int', 'm_WrapMode', 4)
  field(2, 'int', 'm_FilterMode', 4)
  field(2, 'int', 'm_Aniso', 4)
  field(2, 'float', 'm_MipBias', 4)
  field(1, 'TypelessData', 'image data', -1, aligned)
  field(2, 'int', 'size', 4)
  field(2, 'UInt8', 'data', 1)
  field(1, 'StreamingInfo', 'm_StreamData')
  field(2, 'unsigned int', 'offset', 4)
  field(2, 'unsigned int', 'size', 4)
  string(2, 'path')
  return Buffer.concat([words(28), Buffer.of(0, 255, 255), Buffer.alloc(16), build()])
}

export function textureArchive(
  fault?: Fault,
  image?: {
    type: number
    count: number
    pixels: Buffer
    srgb?: boolean
    filter?: number
    width?: number
  },
  name = 'Tint',
  entries?: readonly (readonly [string, bigint])[],
  other = 'Other',
) {
  const { prefix } = sceneRecords()
  const type = textureType(!!entries)
  const objects = [
    name + '_low',
    fault === 'missing' ? 'Else' : name,
    fault === 'duplicate' ? name : other,
  ].map((name, i) => {
    const pixels = image?.pixels ?? Buffer.of(255, 0, 0, 0, 0, 0, 0, 0, 0, 248, 0, 0, 0, 0, 0, 0)
    const data = Buffer.concat([
      label(name),
      words(
        image?.width ?? 4,
        4,
        fault === 'size' ? 15 : pixels.length,
        i === 0 || fault === 'format' ? 1 : (image?.type ?? 12),
        fault === 'mip' ? 2 : (image?.count ?? 1) >>> 0,
        fault === 'count' ? 3 : 1,
        fault === 'dimension' ? 3 : 2,
        fault === 'space' ? 2 : Number(!!image?.srgb),
        fault === 'wrap' ? 2 : 1,
        fault === 'filter' ? 0 : (image?.filter ?? 1),
        fault === 'aniso' ? 2 : fault === 'anisoOff' ? 0 : fault === 'anisoHigh' ? 17 : 1,
        fault === 'bias' ? 0x3f800000 : 0,
        fault === 'length' ? 32 : pixels.length,
      ),
      pixels,
      Buffer.alloc(entries ? (4 - (pixels.length % 4)) % 4 : 0),
      words(0, fault === 'external' ? 16 : 0),
      label(fault === 'path' ? 'file' : ''),
    ])
    return { id: BigInt(i + 1), index: 0, data }
  })
  const classes = [type]
  if (entries) {
    const root = bundleDirectory(entries)
    classes.push(root.type)
    objects.push({ id: 4n, index: 1, data: root.data })
  }
  return assembleScene({ prefix, classes, objects }).bundle
}
