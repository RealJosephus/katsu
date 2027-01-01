import type { WireField } from './objectLinksLayout'
import type { SerializedFile, SerializedType } from './serialized'

// Only wire properties consumed by objectLayout. No synthetic tree is
// attached to the serialized file or exposed as original metadata.
function field(
  level: number,
  type: string,
  name: string,
  byteSize = -1,
  aligned = false,
): WireField {
  return {
    level,
    type,
    name,
    byteSize,
    flags: Number(type === 'Array' || type === 'TypelessData'),
    metaFlags: aligned ? 0x4000 : 0,
  }
}
function integer(level: number, name: string) {
  return field(level, 'int', name, 4)
}
function array(level: number) {
  return [field(level, 'Array', 'Array'), integer(level + 1, 'size')]
}
function string(level: number, name: string) {
  return [
    field(level, 'string', name),
    field(level + 1, 'Array', 'Array', -1, true),
    integer(level + 2, 'size'),
    field(level + 2, 'char', 'data', 1),
  ]
}
function pointer(level: number, name: string) {
  return [
    field(level, 'PPtr<Object>', name, 12),
    integer(level + 1, 'm_FileID'),
    field(level + 1, 'SInt64', 'm_PathID', 8),
  ]
}
function asset(level: number, name: string) {
  return [
    field(level, 'AssetInfo', name, 20),
    integer(level + 1, 'preloadIndex'),
    integer(level + 1, 'preloadSize'),
    ...pointer(level + 1, 'asset'),
  ]
}
const bundle = [
  field(0, 'AssetBundle', 'Base'),
  ...string(1, 'm_Name'),
  field(1, 'vector', 'm_PreloadTable'),
  ...array(2),
  ...pointer(3, 'data'),
  field(1, 'map', 'm_Container'),
  ...array(2),
  field(3, 'pair', 'data'),
  ...string(4, 'first'),
  ...asset(4, 'second'),
  ...asset(1, 'm_MainAsset'),
  field(1, 'unsigned int', 'm_RuntimeCompatibility', 4),
  ...string(1, 'm_AssetBundleName'),
  field(1, 'vector', 'm_Dependencies'),
  ...array(2),
  ...string(3, 'data'),
  field(1, 'bool', 'm_IsStreamedSceneAssetBundle', 1, true),
]
const texture = [
  field(0, 'Texture2D', 'Base'),
  ...string(1, 'm_Name'),
  integer(1, 'm_Width'),
  integer(1, 'm_Height'),
  integer(1, 'm_CompleteImageSize'),
  integer(1, 'm_TextureFormat'),
  integer(1, 'm_MipCount'),
  field(1, 'bool', 'm_IsReadable', 1, true),
  integer(1, 'm_ImageCount'),
  integer(1, 'm_TextureDimension'),
  field(1, 'GLTextureSettings', 'm_TextureSettings', 16),
  integer(2, 'm_FilterMode'),
  integer(2, 'm_Aniso'),
  field(2, 'float', 'm_MipBias', 4),
  integer(2, 'm_WrapMode'),
  integer(1, 'm_LightmapFormat'),
  integer(1, 'm_ColorSpace'),
  field(1, 'TypelessData', 'image data', -1, true),
  integer(2, 'size'),
  field(2, 'UInt8', 'data', 1),
  field(1, 'StreamingInfo', 'm_StreamData'),
  field(2, 'unsigned int', 'offset', 4),
  field(2, 'unsigned int', 'size', 4),
  ...string(2, 'path'),
]
for (const plan of [bundle, texture]) {
  plan.forEach(Object.freeze)
  Object.freeze(plan)
}

/** The newline suffix is part of a specific on-disk producer version.
 * Never trim version strings or use a neighbouring build's fields. */
export function knownLayout(
  file: SerializedFile,
  type: SerializedType,
): readonly WireField[] | undefined {
  if (
    file.hasTypeTree ||
    type.nodes !== null ||
    file.formatVersion !== 17 ||
    !file.littleEndian ||
    file.targetPlatform !== 5 ||
    (file.unityVersion !== '5.6.2f1' && file.unityVersion !== '5.6.2f1\n2') ||
    type.stripped ||
    type.scriptTypeIndex !== -1 ||
    type.scriptId !== null
  )
    return
  if (type.classId === 142 && type.typeHash === 'f284abb6f2df17ebedae2b6b50436810') return bundle
  if (type.classId === 28 && type.typeHash === '01053c13f5acc24d9236a5e6e7e1410d') return texture
}
