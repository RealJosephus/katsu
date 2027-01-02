import { list } from './appearance'

export function bodyLayerLists(fault?: 'layout' | 'range' | 'source' | 'empty' | 'category') {
  function choices(script: string, category: number, key: string, count: number) {
    const extra = script.endsWith('_50')
    const rows = Array.from({ length: count }, (_, i) => {
      const id = (extra ? 200 : 0) + count - 1 - i
      const none = !id && (category !== 423 || fault === 'empty')
      return {
        ID: String(id),
        Name: 'Choice ' + id,
        Kind: '0',
        Possess: extra ? '2' : '1',
        MainAB: none
          ? '0'
          : 'chara/' + (fault === 'source' && extra ? 'mt_body_paint_00' : script) + '.unity3d',
        [key]: none ? '0' : 'Source_' + (id + 10),
        ThumbAB: none ? 'chara/etc.unity3d' : 'chara/thumb/' + script + '.unity3d',
        ThumbTex: none ? 'thumb_none' : 'Thumbnail_' + id,
      }
    })
    return list(script, category, rows)
  }
  const layout = 'bodypaint_layout_00'
  const positions = Array.from({ length: 20 }, (_, i) => ({
    ID: String(i),
    Name: 'Position ' + i,
    Kind: '0',
    PosX: '.04',
    PosY: '-.01',
    Rot: '0',
    Scale: '-2',
    CenterX: fault === 'layout' ? '0x20' : '.25',
    MoveX: '.125',
    CenterY: '-.5',
    MoveY: '.25',
    CenterScale: '-4',
    AddScale: fault === 'range' ? '-1' : '3',
    ThumbAB: 'chara/thumb/' + layout + '.unity3d',
    ThumbTex: 'Location_' + i,
  }))
  return {
    base: new Map([
      list(layout, fault === 'category' ? 2 : 3, positions),
      choices('mt_body_paint_00', 421, 'PaintTex', 24),
      choices('mt_sunburn_00', 422, 'SunburnTex', 9),
      choices('mt_nip_00', 423, 'NipTex', 7),
      choices('mt_underhair_00', 424, 'UnderhairTex', 14),
    ]),
    extra: new Map([choices('mt_body_paint_50', 421, 'PaintTex', 3)]),
  }
}
