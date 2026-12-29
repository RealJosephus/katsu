// A type tree can address the format's shared ASCII symbol pool instead of
// the file-local UTF-8 pool. Only symbol starts are valid references.
const symbols = new Map<number, string>()
function group(start: number, labels: string) {
  let offset = start
  for (const label of labels.split('|')) {
    symbols.set(offset, label)
    offset += label.length + 1
  }
}

group(0, 'AABB|AnimationClip|AnimationCurve|AnimationState|Array|Base|BitField|bitset')
group(76, 'bool|char|ColorRGBA|Component|data|deque|double|dynamic_array|FastPropertyName')
group(155, 'first|float|Font|GameObject|Generic Mono|GradientNEW|GUID|GUIStyle')
group(222, 'int|list|long long|map|Matrix4x4f|MdFour|MonoBehaviour|MonoScript')
group(288, 'm_ByteSize|m_Curve|m_EditorClassIdentifier|m_EditorHideFlags|m_Enabled|m_ExtensionPtr')
group(374, 'm_GameObject|m_Index|m_IsArray|m_IsStatic|m_MetaFlag|m_Name|m_ObjectHideFlags')
group(452, 'm_PrefabInternal|m_PrefabParentObject|m_Script|m_StaticEditorFlags|m_Type|m_Version')
group(536, 'Object|pair|PPtr<Component>|PPtr<GameObject>|PPtr<Material>|PPtr<MonoBehaviour>')
group(616, 'PPtr<MonoScript>|PPtr<Object>|PPtr<Prefab>|PPtr<Sprite>|PPtr<TextAsset>')
group(688, 'PPtr<Texture>|PPtr<Texture2D>|PPtr<Transform>|Prefab|Quaternionf|Rectf|RectInt')
group(767, 'RectOffset|second|set|short|size|SInt16|SInt32|SInt64|SInt8|staticvector')
group(840, 'string|TextAsset|TextMesh|Texture|Texture2D|Transform|TypelessData')
group(907, 'UInt16|UInt32|UInt64|UInt8|unsigned int|unsigned long long|unsigned short')
group(981, 'vector|Vector2f|Vector3f|Vector4f|m_ScriptingClassIdentifier|Gradient|Type*')

export function sharedSymbol(offset: number) {
  return symbols.get(offset)
}
