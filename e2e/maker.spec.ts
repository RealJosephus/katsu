import { expect, test, type Page } from '@playwright/test'
import { encode } from '@msgpack/msgpack'
import type { Workspace } from '../src/document/workspace'
import { sampleCard, trackingCard } from '../tests/fixtures/kk'
import { patternMenus, characterList } from '../tests/assets/patternFixture'
import { makerSkinFiles } from '../tests/fixtures/maker'
import { makerSceneFile } from '../tests/fixtures/makerScene'
import { openRuntime } from './browser'

declare global {
  interface Window {
    makerDocument: Workspace
    failedBackgrounds: string[]
    stopMaker: () => void
  }
}

async function openMaker(
  page: Page,
  unlock = false,
  overview: boolean | 'female' | 'male' | 'expandedMale' = false,
  images?: 'empty' | 'gallery',
  expression?: 'stock' | 'sidebar' | 'patterns' | 'foreground' | 'tracking',
  pupils = false,
) {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await openRuntime(page)
  const { assets, resource } = makerSkinFiles()
  const opening = typeof overview === 'string' ? overview : undefined
  await page.evaluate(
    async ({
      index,
      stream,
      scene,
      card,
      unlock,
      images,
      expression,
      patterns,
      detailMenus,
      pupils,
      opening,
    }) => {
      const path = '/web/legacy/maker.js'
      const {
        loadMakerTracking,
        loadMakerProfile,
        loadMakerPatterns,
        loadMakerSkin,
        loadMakerMessages,
        loadMakerDetailTitles,
        initialMakerSelection,
        mountMakerShapes,
      }: typeof import('../src/web/legacy/maker') = await import(path)
      const controller = new AbortController()
      const { signal } = controller
      const messages = await loadMakerMessages(
        new File([Uint8Array.from(atob(scene), (c) => c.charCodeAt(0))], 'level2'),
        signal,
      )
      const name = 'sharedassets2.assets'
      const skin = await loadMakerSkin(
        new File([Uint8Array.from(index)], name),
        new File([Uint8Array.from(stream)], name + '.resS'),
        signal,
      )
      const catalog = patterns
        ? await loadMakerPatterns(
            new File([Uint8Array.from(patterns.menus)], 'customscenelist.unity3d'),
            new File([Uint8Array.from(patterns.characters)], '00.unity3d'),
            signal,
          )
        : undefined
      const w = (window.makerDocument = new window.runtime.Workspace())
      const source = new File([Uint8Array.from(card)], 'Character.png')
      const { loaded } = await window.runtime.openFiles(w, [source], signal)
      const original = loaded[0]!
      async function skinControls() {
        const path = '/document/makerSkinLighting.js'
        const { bindSkinLighting }: typeof import('../src/document/makerSkinLighting') =
          await import(path)
        return bindSkinLighting(original).fields
      }
      async function skinDetails() {
        const path = '/web/legacy/maker/skinDetails.js'
        const { bindDetailOptions }: typeof import('../src/web/legacy/maker/skinDetails') =
          await import(path)
        const titles = await loadMakerDetailTitles(
          new File([Uint8Array.from(detailMenus!)], 'customscenelist.unity3d'),
          signal,
        )
        function rows(ids: number[], face: boolean) {
          return new Map(
            ids.map((id) => {
              const image = {
                format: 'rgba8' as const,
                repeat: false,
                srgb: false,
                width: 1,
                height: 2,
                pixels: Uint8Array.of(id * 40, 0, 0, 255, 0, 0, 80, 255),
              }
              return [
                id,
                {
                  id,
                  label: (face ? 'Face ' : 'Body ') + id,
                  thumbnail: { ...image, srgb: true },
                  maps: face && !id ? null : { normal: image, line: image },
                },
              ]
            }),
          )
        }
        const { controls } = bindDetailOptions(original, w, {
          face: rows([0, 2, 3, 5, 1, 4], true),
          body: rows([0, 1, 2, 3], false),
        })
        return { ...controls, titles }
      }
      async function trackingFields() {
        const path = '/document/makerTracking.js'
        const { bindLookControls }: typeof import('../src/document/makerTracking') = await import(
          path
        )
        const menus = await loadMakerTracking(
          new File([Uint8Array.from(patterns!.menus)], 'customscenelist.unity3d'),
          signal,
        )
        return bindLookControls(original, menus).fields
      }
      const tracking = expression === 'tracking' ? await trackingFields() : undefined
      const copy = Uint8Array.from(card)
      const chin = original.fields.find((f) => f.id === 'f6')!
      new DataView(copy.buffer).setFloat32(chin.offset, 0.125)
      const width = original.fields.find((f) => f.id === 'face.pupilWidth')
      if (width) new DataView(copy.buffer).setFloat32(width.offset, 0.875)
      const { asset } = await window.runtime.run(
        { kind: 'open', source: window.runtime.snapshot(new Blob([copy])), name: 'Default.png' },
        signal,
      )
      const plugin = {
        Name: 'Slider Unlocker',
        GUID: 'com.bepis.bepinex.sliderunlocker',
        Version: '18.2',
        Path: 'BepInEx/plugins/SliderUnlocker.dll',
      }
      const profile =
        unlock &&
        (await loadMakerProfile(
          [
            {
              path: 'BepInEx/Koikatu_PluginList.json',
              file: new File([JSON.stringify([plugin])], 'Koikatu_PluginList.json'),
            },
            { path: plugin.Path, file: new File(['test'], 'SliderUnlocker.dll') },
          ],
          signal,
        ))
      const layer = document.body.appendChild(document.createElement('div'))
      layer.style.cssText = 'position:absolute;inset:0;overflow:hidden'
      const png = async (width: number, name: string) => {
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = 4
        const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!)))
        return new File([blob], name)
      }
      window.failedBackgrounds = []
      const files =
        images === 'gallery'
          ? [
              await png(7, 'Z.png'),
              await png(6, 'X.jpg'),
              await png(3, 'a.PNG'),
              new File(['bad'], 'bad.png'),
            ]
          : []
      window.stopMaker = mountMakerShapes(
        document.body.appendChild(document.createElement('main')),
        w,
        {
          defaults: [asset],
          messages,
          selection: opening
            ? initialMakerSelection
            : { category: 'face', face: 'ears', body: 'upper' },
          ...(opening && { skinLighting: await skinControls(), skinDetails: await skinDetails() }),
          ...(opening === 'expandedMale' && {
            expandMaleMaker: { height: true, underhair: true, compatibility: true },
          }),
          ...(expression && {
            expressions: {
              asset: original,
              ...(catalog && { catalog, eyeMenu: catalog.eyes }),
              ...(expression === 'foreground' && {
                foreground: {
                  eyes: original.fields.find((f) => f.id === 'face.foregroundEyes')!,
                  brows: original.fields.find((f) => f.id === 'face.foregroundEyebrow')!,
                },
              }),
              ...(pupils && {
                pupils: ['hlUpY', 'hlDownY', 'pupilX', 'pupilY', 'pupilWidth', 'pupilHeight'].map(
                  (name) => original.fields.find((f) => f.id === 'face.' + name)!,
                ),
              }),
              ...(tracking && { tracking }),
              sidebarScroll: expression === 'sidebar' || expression === 'tracking',
            },
          }),
          ...(images && {
            backgrounds: {
              layer,
              files,
              onError: (file: File) => window.failedBackgrounds.push(file.name),
            },
          }),
          skin,
          ...(profile && profile.sliderUnlocker && { sliderUnlocker: profile.sliderUnlocker }),
        },
      )
    },
    {
      detailMenus: opening ? Array.from(patternMenus()) : undefined,
      patterns:
        expression === 'patterns' || expression === 'foreground' || expression === 'tracking'
          ? { menus: Array.from(patternMenus()), characters: Array.from(characterList()) }
          : undefined,
      index: Array.from(assets),
      scene: makerSceneFile().toString('base64'),
      stream: Array.from(resource),
      images,
      expression,
      pupils,
      opening,
      card: Array.from(
        expression === 'tracking'
          ? trackingCard({ eyesYure: false }, 'KK', {
              hlUpY: 0.5,
              hlDownY: 0.5,
              pupilX: 0.5,
              pupilY: 0.5,
              pupilWidth: 0.75,
              pupilHeight: 0.625,
            })
          : sampleCard(
              'KK',
              !!overview,
              expression
                ? encode(
                    {
                      version: '0.0.0',
                      eyesOpenMax: 0.75,
                      eyesBlink: true,
                      mouthOpenMax: 0.25,
                      ...(pupils && { eyesYure: false }),
                      ...((expression === 'patterns' || expression === 'foreground') && {
                        eyebrowPtn: 0,
                        eyesPtn: 0,
                        mouthPtn: 0,
                        tongueState: 0,
                      }),
                    },
                    { forceFloat32: true },
                  )
                : undefined,
              expression === 'patterns' || expression === 'foreground'
                ? {
                    foregroundEyes: 0,
                    foregroundEyebrow: 2,
                    ...(pupils && {
                      hlUpY: 0.5,
                      hlDownY: 0.5,
                      pupilX: 0.5,
                      pupilY: 0.5,
                      pupilHeight: 0.625,
                      pupilWidth: 0.75,
                    }),
                  }
                : opening
                  ? { detailId: opening === 'female' ? 0 : 5 }
                  : undefined,
              opening ? { detailId: 0, drawAddLine: opening !== 'female' } : undefined,
              undefined,
              undefined,
              opening && opening !== 'female' ? 0 : 1,
            ),
      ),
      unlock,
    },
  )
  await expect(page.getByRole('slider')).toHaveCount(expression || opening ? 7 : 5)
}

test('shares the opening face and body controls with the overviews and persists skin edits', async ({
  page,
}) => {
  await openMaker(page, false, 'female')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const panel = page.locator('.kk-properties')
  const sliders = panel.getByRole('slider')
  const boxes = panel.getByRole('textbox')
  const edit = async (row: number, value: string) => {
    await boxes.nth(row).fill(value)
    await boxes.nth(row).press('Enter')
  }
  await expect(button('General face')).toHaveAttribute('aria-pressed', 'true')
  expect(await button('General face').boundingBox()).toEqual({
    x: 4,
    y: 96,
    width: 120,
    height: 32,
  })
  expect(await panel.boundingBox()).toEqual({ x: 148, y: 96, width: 456, height: 420 })
  const face = ['37', '42', '51', '59', '61', '72', '91']
  for (const [i, y] of [206, 242, 278, 314, 350, 386, 488].entries()) {
    expect(await sliders.nth(i).boundingBox()).toEqual({ x: 324, y, width: 144, height: 20 })
    await edit(i, face[i]!)
  }
  await expect(boxes.nth(3)).toHaveValue('58')
  await button('Restore Face detail').click()
  await expect(boxes.last()).toHaveValue('25')
  await page.evaluate(() => window.makerDocument.undo())
  await expect(boxes.last()).toHaveValue('91')
  await button('All shapes').click()
  for (const [i, text] of ['37', '42', '51', '58', '61', '72'].entries())
    await expect(boxes.nth(i)).toHaveValue(text)
  await edit(0, '73')
  await button('General face').click()
  await expect(boxes.first()).toHaveValue('73')
  await button('Body').click()
  await expect(button('General body')).toHaveAttribute('aria-pressed', 'true')
  await expect(sliders).toHaveCount(4)
  expect(await panel.boundingBox()).toEqual({ x: 148, y: 96, width: 456, height: 390 })
  for (const [i, y] of [104, 140, 292, 418].entries()) {
    expect(await sliders.nth(i).boundingBox()).toEqual({ x: 324, y, width: 144, height: 20 })
    await edit(i, ['42', '55', '19', '89'][i]!)
  }
  const line = page.getByRole('checkbox', { name: 'Show skin lines' })
  expect(await line.boundingBox()).toEqual({ x: 156, y: 454, width: 24, height: 24 })
  await line.press('Space')
  await expect(line).not.toBeChecked()
  await line.press('Enter')
  await expect(line).toBeChecked()
  await line.press('ArrowUp')
  await expect(sliders.nth(2)).toBeFocused()
  await line.press('d')
  await expect(sliders.last()).toBeFocused()
  await page.evaluate(() => window.makerDocument.undo())
  await expect(line).not.toBeChecked()
  await page.evaluate(() => window.makerDocument.redo())
  await expect(line).toBeChecked()
  await button('All shapes').click()
  await expect(boxes.first()).toHaveValue('42')
  await expect(boxes.nth(1)).toHaveValue('55')
  await button('Minimum').click()
  await button('General body').click()
  await expect(boxes.first()).toHaveValue('0')
  await expect(boxes.nth(2)).toHaveValue('19')
  await expect(boxes.last()).toHaveValue('89')
  await expect(line).toBeChecked()
  await page.evaluate(() => window.makerDocument.undo())
  await expect(boxes.first()).toHaveValue('42')
  const saved = await page.evaluate(async () => {
    const w = window.makerDocument
    const item = w.selected!
    const { snapshot, changes, run } = window.runtime
    const signal = new AbortController().signal
    const edits = changes(item)
    const { copy } = await run({ kind: 'copy', source: item.asset.source, edits }, signal)
    const { asset } = await run(
      { kind: 'open', source: snapshot(copy), name: 'Edited.png' },
      signal,
    )
    w.add([asset])
    return Object.fromEntries(
      edits.map(({ field }) => [field, asset.fields.find((f) => f.id === field)!.value]),
    )
  })
  expect(saved).toEqual({
    f0: Math.fround(0.73),
    f1: Math.fround(0.42),
    f2: Math.fround(0.51),
    f3: Math.fround(0.59),
    f4: Math.fround(0.61),
    f5: Math.fround(0.72),
    'face.detailPower': Math.fround(0.91),
    b0: Math.fround(0.42),
    b1: Math.fround(0.55),
    'body.detailPower': Math.fround(0.19),
    'body.skinGlossPower': Math.fround(0.89),
    'body.drawAddLine': 1,
  })
  // The new character requires its own live material bindings.
  await expect(button('General body')).toHaveCount(0)
  await expect(line).toHaveCount(0)
  await page.evaluate(() => window.makerDocument.select(window.makerDocument.items[0]!.id))
  await expect(line).toBeChecked()
})

test('keeps detail highlights, hovered captions and applied card values independent', async ({
  page,
}) => {
  await openMaker(page, false, 'female')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const face = button('Face detail type')
  const body = button('Body detail type')
  const dialog = page.getByRole('dialog')
  const cells = dialog.getByRole('option')
  const output = dialog.locator('output')
  const edits = () => page.evaluate(() => window.runtime.changes(window.makerDocument.selected!))
  const selected = dialog.locator('[aria-selected=true]')
  await expect(face).toHaveText('Face 0')
  expect(await face.boundingBox()).toEqual({ x: 328, y: 428, width: 272, height: 48 })
  expect(await face.locator('canvas').boundingBox()).toEqual({
    x: 552,
    y: 432,
    width: 40,
    height: 40,
  })
  await face.press('Enter')
  await expect(dialog).toHaveAccessibleName('Face paint options')
  expect(await dialog.boundingBox()).toEqual({ x: 628, y: 96, width: 400, height: 640 })
  expect(await button('Close').boundingBox()).toEqual({ x: 1000, y: 100, width: 20, height: 20 })
  expect(await button('Previous detail').boundingBox()).toEqual({
    x: 632,
    y: 128,
    width: 32,
    height: 32,
  })
  expect(await button('Next detail').boundingBox()).toEqual({
    x: 992,
    y: 128,
    width: 32,
    height: 32,
  })
  await expect(cells).toHaveCount(6)
  expect(
    await cells.evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label'))),
  ).toEqual([0, 2, 3, 5, 1, 4].map((n) => 'Face ' + n))
  expect(await cells.last().boundingBox()).toEqual({ x: 880, y: 290, width: 112, height: 112 })
  await cells.nth(1).hover()
  await expect(output).toHaveText('Face 2')
  await expect(selected).toHaveAccessibleName('Face 0')
  await dialog.locator('.kk-detail-title').hover()
  await expect(output).toHaveText('Face 0')
  await cells.nth(1).press('Enter')
  await expect(selected).toHaveAccessibleName('Face 2')
  await expect(face).toHaveText('Face 0')
  await expect(output).toHaveText('Face 0')
  expect(await edits()).toEqual([])
  await button('Close').click()
  await expect(dialog).toHaveCount(0)
  await face.click()
  await expect(selected).toHaveAccessibleName('Face 2')
  await button('Next detail').click()
  await expect(face).toHaveText('Face 3')
  await cells.nth(1).press('Enter')
  await button('Body').click()
  await expect(dialog).toHaveCount(0)
  expect(await body.boundingBox()).toEqual({ x: 328, y: 232, width: 272, height: 48 })
  await body.click()
  await expect(dialog).toHaveAccessibleName('Body options')
  await expect(cells).toHaveCount(4)
  await button('Previous detail').click()
  await expect(body).toHaveText('Body 3')
  await button('Next detail').click()
  await expect(body).toHaveText('Body 0')
  await cells.nth(2).click()
  await body.click()
  await expect(dialog).toHaveCount(0)
  await button('Face').click()
  await expect(selected).toHaveAccessibleName('Face 3')
  await cells.nth(3).click()
  await expect(face).toHaveText('Face 5')
  expect(await edits()).toEqual(
    expect.arrayContaining([
      { field: 'face.detailId', value: 5 },
      { field: 'body.detailId', value: 2 },
    ]),
  )
  await cells.nth(3).click()
  await page.evaluate(() => window.makerDocument.undo())
  await expect(selected).toHaveAccessibleName('Face 3')
  await page.evaluate(() => window.makerDocument.redo())
  await expect(selected).toHaveAccessibleName('Face 5')
  await button('Close').press('ArrowDown')
  await expect(button('Next detail')).toBeFocused()
  await button('Next detail').press('ArrowUp')
  await expect(button('Close')).toBeFocused()
  await face.press('ArrowDown')
  await expect(page.locator('.kk-detail .kk-number')).toBeFocused()
  await page.setViewportSize({ width: 960, height: 540 })
  await expect.poll(() => dialog.boundingBox()).toEqual({ x: 314, y: 48, width: 200, height: 320 })
  await cells.last().click()
  await expect(face).toHaveText('Face 4')
  await button('Next detail').click()
  await expect(face).toHaveText('Face 0')
  expect(await edits()).toEqual([{ field: 'body.detailId', value: 2 }])
})

for (const profile of ['male', 'expandedMale'] as const) {
  test('uses the correct height row on the opening body panel for ' + profile, async ({ page }) => {
    const expanded = profile === 'expandedMale'
    await openMaker(page, expanded, profile)
    await expect(page.locator('.kk-kind')).toHaveText('Face 5')
    await page.getByRole('button', { name: 'Body', exact: true }).click()
    const height = page.getByRole('textbox', { name: 'Height (%)', exact: true })
    await expect(height).toHaveCount(expanded ? 1 : 0)
    expect(await page.locator('.kk-kind').boundingBox()).toEqual({
      x: 328,
      y: expanded ? 232 : 196,
      width: 272,
      height: 48,
    })
    await expect(page.getByRole('checkbox', { name: 'Show skin lines' })).toBeChecked()
    const head = page.getByRole('slider', { name: 'Head size' })
    expect(await head.boundingBox()).toEqual({
      x: 324,
      y: expanded ? 140 : 104,
      width: 144,
      height: 20,
    })
    await head.press('ArrowDown')
    await expect(head).toBeFocused()
    if (expanded) {
      await height.fill('127')
      await height.press('Enter')
      await expect(height).toHaveValue('127')
    }
    await page.getByRole('button', { name: 'All shapes' }).click()
    await expect(height).toHaveCount(0)
    await page.getByRole('button', { name: 'General body' }).click()
    if (expanded) await expect(height).toHaveValue('127')
    await page.getByRole('checkbox', { name: 'Show skin lines' }).click()
    await expect(page.getByRole('checkbox', { name: 'Show skin lines' })).not.toBeChecked()
  })
}

test('loads both shape menus in native positions and saves one field through a worker', async ({
  page,
}) => {
  await openMaker(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  expect(await button('Face').boundingBox()).toEqual({ x: 4, y: 4, width: 64, height: 64 })
  expect(await button('Body').boundingBox()).toEqual({ x: 76, y: 4, width: 64, height: 64 })
  expect(await button('Ears').boundingBox()).toEqual({ x: 4, y: 136, width: 120, height: 32 })
  await button('Chin').click()
  const jaw = page.getByRole('textbox', { name: 'Lower jaw height (%)' })
  await expect(jaw).toHaveValue('50')
  expect(await jaw.boundingBox()).toEqual({ x: 492, y: 102, width: 40, height: 24 })
  await jaw.focus()
  await page.keyboard.type('47.5')
  await expect(jaw).toHaveValue('475')
  await jaw.press('Enter')
  await expect(jaw).toHaveValue('100')
  await jaw.fill('42')
  await jaw.press('Escape')
  await expect(jaw).toHaveValue('100')
  await button('Body').click()
  for (const [label, slot, n] of [
    ['Upper body', 2, 8],
    ['Lower body', 3, 8],
    ['Arms', 4, 7],
    ['Legs', 5, 9],
  ] as const) {
    expect(await button(label).boundingBox()).toEqual({
      x: 4,
      y: 96 + 40 * slot,
      width: 120,
      height: 32,
    })
    await button(label).click()
    await expect(button(label)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('slider')).toHaveCount(n)
  }
  await button('Face').click()
  await expect(button('Chin')).toHaveAttribute('aria-pressed', 'true')
  await expect(jaw).toHaveValue('100')
  await button('Reset').first().click()
  await expect(jaw).toHaveValue('12')
  await page.evaluate(() => window.makerDocument.undo())
  await expect(jaw).toHaveValue('100')
  await page.evaluate(() => window.makerDocument.redo())
  await expect(jaw).toHaveValue('12')
  const result = await page.evaluate(async () => {
    const w = window.makerDocument
    const { run, changes, snapshot } = window.runtime
    const signal = new AbortController().signal
    const item = w.selected!
    const { copy } = await run(
      { kind: 'copy', source: item.asset.source, edits: changes(item) },
      signal,
    )
    const { asset } = await run({ kind: 'open', source: snapshot(copy), name: 'Saved.png' }, signal)
    const path = '/web/legacy/maker.js'
    const { sharesMakerAssembly }: typeof import('../src/web/legacy/maker') = await import(path)
    return {
      matches: await sharesMakerAssembly(item.asset, asset, signal),
      revision: w.revision,
      fields: asset.fields.filter((f) => f.value !== 0.5).map((f) => [f.id, f.value]),
    }
  })
  expect(result).toEqual({ matches: true, revision: 5, fields: [['f6', 0.125]] })
})

test('keeps a single drag revision and cancels capture on blur and selection changes', async ({
  page,
}) => {
  await openMaker(page)
  const slider = page.getByRole('slider').first()
  const input = page.getByRole('textbox').first()
  expect(await slider.boundingBox()).toEqual({ x: 324, y: 104, width: 144, height: 20 })
  const state = () =>
    page.evaluate(() => {
      const w = window.makerDocument
      return [w.revision, w.preview?.value ?? null, w.selected!.writes.length]
    })
  await page.mouse.move(396, 114)
  await page.mouse.down()
  await page.mouse.move(427, 114, { steps: 5 })
  expect(await state()).toEqual([1, 0.75, 0])
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.up()
  expect(await state()).toEqual([1, null, 0])
  await page.mouse.move(396, 114)
  await page.mouse.down()
  await page.mouse.move(365, 114, { steps: 4 })
  await page.mouse.up()
  expect(await state()).toEqual([2, null, 1])
  await expect(input).toHaveValue('25')
  await slider.press('ArrowRight')
  await expect(input).toHaveValue('35')
  await slider.hover()
  await page.mouse.wheel(0, -100)
  await expect(input).toHaveValue('34')
  await page.mouse.down()
  await page.mouse.move(460, 114)
  await page.evaluate(() => window.makerDocument.duplicate())
  await page.mouse.up()
  await expect(input).toHaveValue('34')
  expect(await state()).toEqual([5, null, 1])
})

test('retains the extended slider span until a numeric submission or reset', async ({ page }) => {
  await openMaker(page, true)
  const slider = page.getByRole('slider').first()
  const input = page.getByRole('textbox').first()
  await input.focus()
  await page.keyboard.type('47.5')
  await input.press('Enter')
  await expect(input).toHaveValue('475')
  await expect(slider).toHaveAttribute('aria-valuemax', '500')
  await slider.press('ArrowLeft')
  await expect(input).toHaveValue('415')
  await slider.click({ position: { x: 72, y: 10 } })
  await expect(input).toHaveValue('200')
  await expect(slider).toHaveAttribute('aria-valuemax', '500')
  await input.fill('-124')
  await input.press('Tab')
  await expect(slider).toHaveAttribute('aria-valuemin', '-200')
  await expect(slider).toHaveAttribute('aria-valuemax', '200')
  await page.getByRole('button', { name: 'Reset' }).first().click()
  await expect(slider).toHaveAttribute('aria-valuemin', '-100')
  await expect(input).toHaveValue('50')
})

test.describe('touch', () => {
  test.use({ hasTouch: true })
  test('selects one foreground option per tap on a scaled menu', async ({ page }) => {
    await openMaker(page, false, false, 'empty', 'foreground')
    await page.setViewportSize({ width: 960, height: 540 })
    const eyes = page.getByRole('button', { name: 'Eyes', exact: true })
    await expect.poll(() => eyes.boundingBox()).toEqual({ x: 2, y: 168, width: 60, height: 16 })
    await eyes.tap()
    const rev = () => page.evaluate(() => window.makerDocument.revision)
    const before = await rev()
    await page.touchscreen.tap(288, 335)
    await expect(page.getByRole('radio', { name: 'On', exact: true })).toBeChecked()
    await page.touchscreen.tap(274, 335)
    expect(await rev()).toBe(before + 1)
    await page.touchscreen.tap(168, 335)
    await expect(page.getByRole('radio', { name: 'Use configuration' })).toBeChecked()
    expect(await rev()).toBe(before + 2)
  })
  test('scales with the viewport and prevents a cancelled pointer from reaching history', async ({
    page,
  }) => {
    await openMaker(page)
    await page.setViewportSize({ width: 960, height: 540 })
    const slider = page.getByRole('slider').first()
    await expect.poll(() => slider.boundingBox()).toEqual({ x: 162, y: 52, width: 72, height: 10 })
    await page.touchscreen.tap(214, 57)
    await expect(page.getByRole('textbox').first()).toHaveValue('75')
    await slider.evaluate((node) =>
      node.addEventListener(
        'pointerdown',
        (event) => {
          node.setAttribute('data-pointer', String((event as PointerEvent).pointerId))
        },
        { once: true },
      ),
    )
    await page.mouse.move(214, 57)
    await page.mouse.down()
    await page.mouse.move(183, 57)
    await expect(page.getByRole('textbox').first()).toHaveValue('25')
    await slider.evaluate((node) =>
      node.dispatchEvent(
        new PointerEvent('pointercancel', {
          bubbles: true,
          pointerId: Number(node.getAttribute('data-pointer')),
        }),
      ),
    )
    await page.mouse.up()
    await expect(page.getByRole('textbox').first()).toHaveValue('75')
    expect(await page.evaluate(() => window.makerDocument.revision)).toBe(2)
  })
})

test('keeps overview scroll positions and applies ordered presets as one edit', async ({
  page,
}) => {
  await openMaker(page, true, true)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const sliders = page.getByRole('slider')
  const bar = page.getByRole('scrollbar')
  const writes = () => page.evaluate(() => window.makerDocument.selected!.writes)
  expect(await button('All shapes').boundingBox()).toEqual({ x: 4, y: 536, width: 120, height: 32 })
  await button('All shapes').click()
  await expect(sliders).toHaveCount(52)
  await expect(bar).toHaveAttribute('aria-valuemax', '1066')
  expect(await button('Minimum').boundingBox()).toEqual({ x: 156, y: 142, width: 136, height: 24 })
  expect(await sliders.first().boundingBox()).toEqual({ x: 324, y: 180, width: 144, height: 20 })
  await button('Maximum').click()
  expect(await writes()).toEqual(
    Array.from({ length: 52 }, (_, i) => ({ field: 'f' + i, value: 1 })),
  )
  await button('Default').click()
  await expect(sliders.nth(6)).toHaveAttribute('aria-valuenow', '12')
  await page.evaluate(() => window.makerDocument.undo())
  await expect(sliders.nth(6)).toHaveAttribute('aria-valuenow', '100')
  await page.mouse.move(222, 223)
  await page.mouse.wheel(0, 100)
  await expect(bar).toHaveAttribute('aria-valuenow', '50')
  for (const key of ['Home', 'End', 'PageUp', 'PageDown']) {
    await bar.press(key)
    await expect(bar).toHaveAttribute('aria-valuenow', '50')
  }
  await bar.press('ArrowDown')
  await expect(bar).toHaveAttribute('aria-valuenow', '157')
  await bar.press('w')
  await expect(bar).toHaveAttribute('aria-valuenow', '50')
  for (let i = 0; i < 10; ++i) await bar.press('ArrowDown')
  await expect(bar).toHaveAttribute('aria-valuenow', '1066')
  expect(await sliders.last().boundingBox()).toEqual({ x: 324, y: 1020, width: 144, height: 20 })
  await button('Chin').click()
  await expect(sliders.first()).toHaveAttribute('aria-valuenow', '100')
  await button('All shapes').click()
  await expect(bar).toHaveAttribute('aria-valuenow', '1066')
  await button('Body').click()
  expect(await button('All shapes').boundingBox()).toEqual({ x: 4, y: 496, width: 120, height: 32 })
  await button('All shapes').click()
  await expect(sliders).toHaveCount(47)
  await expect(bar).toHaveAttribute('aria-valuemax', '866')
  await button('Minimum').click()
  const changed = await writes()
  expect(changed).toHaveLength(99)
  expect(changed.slice(-3)).toEqual(
    ['body.bustSoftness', 'body.bustWeight', 'body.areolaSize'].map((field) => ({
      field,
      value: 0,
    })),
  )
  expect(changed.slice(52).every(({ value }) => value === 0)).toBe(true)
  await page.mouse.move(610, 225)
  await page.mouse.down()
  await page.mouse.move(610, 850, { steps: 5 })
  await page.mouse.up()
  await expect(bar).toHaveAttribute('aria-valuenow', '866')
  await page.evaluate(() => window.makerDocument.undo())
  expect(await writes()).toHaveLength(52)
})

test('links cheek dimensions to the overview while preserving the independent gloss on copy', async ({
  page,
}) => {
  await openMaker(page, false, true)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  expect(await button('Cheeks').boundingBox()).toEqual({ x: 4, y: 216, width: 120, height: 32 })
  await button('Cheeks').click()
  const sliders = page.getByRole('slider')
  await expect(sliders).toHaveCount(6)
  expect(await sliders.last().boundingBox()).toEqual({ x: 324, y: 284, width: 144, height: 20 })
  const gloss = page.getByRole('textbox').last()
  await gloss.fill('66')
  await gloss.press('Enter')
  await button('All shapes').click()
  await button('Maximum').click()
  await button('Cheeks').click()
  await expect(sliders.first()).toHaveAttribute('aria-valuenow', '100')
  await expect(gloss).toHaveValue('66')
  const reread = await page.evaluate(async () => {
    const item = window.makerDocument.selected!
    const { snapshot, changes, run } = window.runtime
    const signal = new AbortController().signal
    const { copy } = await run(
      { kind: 'copy', source: item.asset.source, edits: changes(item) },
      signal,
    )
    const { asset } = await run(
      { kind: 'open', source: snapshot(copy), name: 'Edited.png' },
      signal,
    )
    return asset.fields.find((f) => f.id === 'face.cheekGlossPower')?.value
  })
  expect(reread).toBe(Math.fround(0.66))
  await button('Reset').last().click()
  await expect(gloss).toHaveValue('31')
})

test('cycles the selected PNGs in directory order and collapses the display panel', async ({
  page,
}) => {
  await openMaker(page, false, false, 'gallery')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const next = button('Next background'),
    prev = button('Previous background'),
    toggle = button('Preview controls')
  const image = page.locator('img.kk-backdrop')
  const number = page.locator('output')
  const width = () => image.evaluate((node) => (node as HTMLImageElement).naturalWidth)
  await expect(image).toHaveCount(1)
  expect(await width()).toBe(7)
  expect(await image.boundingBox()).toEqual({ x: -1, y: 0, width: 1922, height: 1080 })
  expect(await next.boundingBox()).toEqual({ x: 1888, y: 868, width: 24, height: 24 })
  expect(await prev.boundingBox()).toEqual({ x: 1736, y: 868, width: 24, height: 24 })
  expect(await number.boundingBox()).toEqual({ x: 1764, y: 868, width: 120, height: 24 })
  expect(await toggle.boundingBox()).toEqual({ x: 1728, y: 0, width: 192, height: 24 })
  await expect(number).toHaveText('001 / 003')
  await next.click()
  await expect(number).toHaveText('002 / 003')
  await expect.poll(width).toBe(3)
  await toggle.click()
  await expect(next).toBeHidden()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(await width()).toBe(3)
  await toggle.click()
  await next.click()
  await expect(number).toHaveText('003 / 003')
  await expect.poll(() => page.evaluate(() => window.failedBackgrounds)).toEqual(['bad.png'])
  expect(await width()).toBe(3)
  await next.click()
  await expect.poll(width).toBe(7)
  await prev.click()
  await expect(number).toHaveText('003 / 003')
  await prev.click()
  await expect.poll(width).toBe(3)
  await prev.click()
  await expect.poll(width).toBe(7)
  const rapid = await page.evaluate(async () => {
    const arrow = document.querySelector<HTMLButtonElement>('.kk-next')!
    for (let i = 0; i < 19; i++) {
      arrow.click()
      await Promise.resolve()
    }
    return window.makerDocument.revision
  })
  expect(rapid).toBe(1)
  await expect(number).toHaveText('002 / 003')
  await expect.poll(width).toBe(3)
  await page.evaluate(() => window.stopMaker())
  await expect(image).toHaveCount(0)
})

test('prevents a zero-length background cycle without blocking other controls', async ({
  page,
}) => {
  await openMaker(page, false, false, 'empty')
  for (const name of ['Next background', 'Previous background'])
    await expect(page.getByRole('button', { name })).toBeDisabled()
  await expect(page.locator('output')).toHaveText('No files')
  await expect(page.locator('img.kk-backdrop')).toHaveCount(0)
  await page.getByRole('button', { name: 'Chin', exact: true }).click()
  await expect(page.getByRole('slider')).toHaveCount(8)
})

for (const mode of ['stock', 'sidebar'] as const) {
  test(
    'edits the ' + mode + ' preview controls through gestures, history and a reopened card',
    async ({ page }) => {
      await openMaker(page, mode === 'sidebar', false, 'empty', mode)
      const eyes = page.getByRole('slider', { name: 'Eye openness' })
      const mouth = page.getByRole('slider', { name: 'Mouth openness' })
      const disabled = page.getByRole('checkbox', { name: 'No blinking' })
      expect(await eyes.boundingBox()).toEqual({ x: 1744, y: 322, width: 160, height: 16 })
      expect(await mouth.boundingBox()).toEqual({ x: 1744, y: 430, width: 160, height: 16 })
      expect(await disabled.boundingBox()).toEqual({ x: 1736, y: 344, width: 20, height: 20 })
      await expect(eyes).toHaveAttribute('aria-valuenow', '75')
      await expect(eyes).toHaveAttribute('aria-valuemax', '100')
      await expect(disabled).not.toBeChecked()
      await disabled.check()
      await mouth.press('ArrowRight')
      await expect(mouth).toHaveAttribute('aria-valuenow', '35')
      await mouth.evaluate((node) =>
        node.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true })),
      )
      await expect(mouth).toHaveAttribute('aria-valuenow', mode === 'stock' ? '36' : '35')
      const revision = () => page.evaluate(() => window.makerDocument.revision)
      const before = await revision()
      await page.mouse.move(1861, 330)
      await page.mouse.down()
      await page.mouse.move(1790, 330)
      await page.keyboard.press('Escape')
      await page.mouse.up()
      expect(await revision()).toBe(before)
      await expect(eyes).toHaveAttribute('aria-valuenow', '75')
      await page.mouse.move(1824, 330)
      await page.mouse.down()
      await page.mouse.move(1809, 330)
      await expect(eyes).toHaveAttribute('aria-valuenow', '40')
      expect(await revision()).toBe(before)
      await page.mouse.up()
      expect(await revision()).toBe(before + 1)
      await page.evaluate(() => window.makerDocument.undo())
      await expect(eyes).toHaveAttribute('aria-valuenow', '75')
      await page.evaluate(() => window.makerDocument.redo())
      const toggle = page.getByRole('button', { name: 'Preview controls' })
      await toggle.click()
      await expect(eyes).toHaveCount(0)
      await toggle.click()
      await expect(eyes).toHaveAttribute('aria-valuenow', '40')
      await expect(disabled).toBeChecked()
      const result = await page.evaluate(async () => {
        const { run, changes, snapshot } = window.runtime
        const item = window.makerDocument.selected!
        const signal = new AbortController().signal
        const { copy } = await run(
          { kind: 'copy', source: item.asset.source, edits: changes(item) },
          signal,
        )
        const { asset } = await run(
          { kind: 'open', source: snapshot(copy), name: 'Edited.png' },
          signal,
        )
        const path = '/web/legacy/maker.js'
        const { sharesMakerAssembly }: typeof import('../src/web/legacy/maker') = await import(path)
        return {
          live: await sharesMakerAssembly(item.asset, asset, signal, { face: true }),
          frozen: await sharesMakerAssembly(item.asset, asset, signal),
          values: asset.fields.filter((f) => f.id.startsWith('status.')).map((f) => f.value),
        }
      })
      expect(result).toEqual({
        live: true,
        frozen: false,
        values: [Math.fround(0.4), 0, expect.closeTo(mode === 'stock' ? 0.36 : 0.35, 6)],
      })
    },
  )
}

test('uses the measured lower waist range on both pages with extended numeric entry', async ({
  page,
}) => {
  await openMaker(page, true, true)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Body').click()
  const width = page.getByRole('slider', { name: 'Lower waist width' })
  const hip = page.getByRole('slider', { name: 'Hip angle' })
  const input = page.getByRole('textbox', { name: 'Lower waist width (%)' })
  for (const menu of ['Lower body', 'All shapes']) {
    await button(menu).click()
    if (menu === 'All shapes') {
      const bar = page.getByRole('scrollbar')
      await bar.press('s')
      await expect(bar).toHaveAttribute('aria-valuenow', '87')
      for (let i = 1; i < 10; ++i) await bar.press('ArrowDown')
      await expect(bar).toHaveAttribute('aria-valuenow', '866')
    }
    await expect(width).toHaveAttribute('aria-valuemin', '0')
    await expect(width).toHaveAttribute('aria-valuemax', '100')
    await expect(hip).toHaveAttribute('aria-valuemin', '-100')
    await expect(hip).toHaveAttribute('aria-valuemax', '200')
    await width.press('ArrowRight')
    await expect(input).toHaveValue('60')
    for (const [text, min, max] of [
      ['-8', '-100', '100'],
      ['113', '0', '200'],
      ['-124', '-200', '100'],
      ['270', '0', '300'],
      ['50', '0', '100'],
    ] as const) {
      await input.fill(text)
      await input.press('Enter')
      await expect(input).toHaveValue(text)
      await expect(width).toHaveAttribute('aria-valuemin', min)
      await expect(width).toHaveAttribute('aria-valuemax', max)
      expect(
        await page.evaluate(
          () => window.makerDocument.selected!.writes.find((e) => e.field === 'b24')!.value,
        ),
      ).toBe(Math.fround(Number(text) / 100))
    }
  }
})

for (const unlock of [false, true])
  test(
    'refreshes an outlying waist without writing the card in ' +
      (unlock ? 'extended' : 'stock') +
      ' mode',
    async ({ page }) => {
      await openMaker(page, unlock, true)
      await page.evaluate(async () => {
        const w = window.makerDocument
        const { snapshot, run } = window.runtime
        const original = w.selected!.asset
        const data = await original.source.blob.arrayBuffer()
        new DataView(data).setFloat32(original.fields.find((f) => f.id === 'b24')!.offset, -0.08)
        const { asset } = await run(
          { kind: 'open', source: snapshot(new Blob([data])), name: 'Outlier.png' },
          new AbortController().signal,
        )
        w.replace(asset, w.capture())
      })
      await page.getByRole('button', { name: 'Body', exact: true }).click()
      await page.getByRole('button', { name: 'Lower body' }).click()
      const row = page.getByRole('group', { name: 'Lower waist width', exact: true })
      const slider = row.getByRole('slider')
      const input = row.getByRole('textbox')
      const changes = () =>
        page.evaluate(() => window.runtime.changes(window.makerDocument.selected!))
      if (unlock) {
        await expect(input).toHaveValue('-8')
        await expect(slider).toHaveAttribute('aria-valuemin', '-100')
        await expect(slider).toHaveAttribute('aria-valuemax', '100')
      } else {
        await expect(input).toHaveValue('0')
        await expect(slider).toHaveAttribute('aria-valuemin', '0')
        await slider.press('ArrowLeft')
      }
      await input.focus()
      await input.press('Enter')
      expect(await changes()).toEqual([])
      await input.fill('00')
      await input.press('Enter')
      expect(await changes()).toEqual([{ field: 'b24', value: 0 }])
      await page.evaluate(() => window.makerDocument.undo())
      expect(await changes()).toEqual([])
      if (unlock) {
        await input.fill('-8')
        await input.press('Enter')
        await expect(input).toHaveValue('-8')
        await expect(slider).toHaveAttribute('aria-valuemin', '-100')
        expect(await changes()).toEqual([])
      } else {
        await expect(input).toHaveValue('0')
      }
      await row.getByRole('button', { name: 'Reset' }).click()
      await expect(input).toHaveValue('50')
      await expect(slider).toHaveAttribute('aria-valuemin', '0')
      expect(await changes()).toEqual([{ field: 'b24', value: 0.5 }])
    },
  )

test('selects complete Maker pattern lists with wraparound, scroll, keyboard and history', async ({
  page,
}) => {
  await openMaker(page, false, false, 'empty', 'patterns')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const brow = button('Eyebrow pattern')
  const mouth = button('Mouth pattern')
  const popup = page.getByRole('listbox')
  const options = popup.getByRole('option')
  const bar = page.getByRole('scrollbar')
  const revision = () => page.evaluate(() => window.makerDocument.revision)
  const before = await revision()
  expect(await brow.boundingBox()).toEqual({ x: 1764, y: 232, width: 120, height: 24 })
  expect(await mouth.boundingBox()).toEqual({ x: 1764, y: 384, width: 120, height: 24 })
  await button('Previous eyebrow pattern').click()
  await expect(brow).toHaveText('Option 16')
  await button('Next eyebrow pattern').click()
  await expect(brow).toHaveText('Option 0')
  await brow.click()
  expect(await popup.boundingBox()).toEqual({ x: 1764, y: 254, width: 120, height: 476 })
  await expect(options).toHaveCount(17)
  await expect(options).toHaveText(
    Array.from({ length: 17 }, (_, i) => 'Option ' + (i === 5 ? 6 : i === 6 ? 5 : i)),
  )
  await expect(bar).toHaveCount(0)
  await expect(options.first()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  await expect(options.nth(1)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(brow).toBeFocused()
  expect(await revision()).toBe(before + 2)
  await brow.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(brow).toHaveText('Option 1')
  await mouth.click()
  await expect(options).toHaveCount(40)
  await expect(options).toHaveText(Array.from({ length: 40 }, (_, i) => 'Option ' + i))
  expect(await popup.boundingBox()).toEqual({ x: 1764, y: 406, width: 120, height: 512 })
  await expect(bar).toHaveAttribute('aria-valuemax', '608')
  const handle = bar.locator('div')
  const box = await handle.boundingBox()
  expect(box).toMatchObject({ x: 1863, y: 409, width: 18 })
  expect(box!.height).toBeCloseTo(22 + (484 * 512) / 1120, 1)
  await popup.evaluate((node) =>
    node.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true })),
  )
  await expect(bar).toHaveAttribute('aria-valuenow', '20')
  await page.mouse.move(1872, 435)
  await page.mouse.down()
  await page.mouse.move(1872, 870, { steps: 5 })
  await page.mouse.up()
  await expect(bar).toHaveAttribute('aria-valuenow', '608')
  await options.last().click()
  await expect(mouth).toHaveText('Option 39')
  await button('Next mouth pattern').click()
  await expect(mouth).toHaveText('Option 0')
  await button('Previous mouth pattern').click()
  await expect(mouth).toHaveText('Option 39')
  await mouth.click()
  await expect(bar).toHaveAttribute('aria-valuenow', '0')
  await expect(options.last()).toHaveAttribute('aria-selected', 'true')
  await page.mouse.click(100, 300)
  await expect(popup).toHaveCount(0)
  expect(await revision()).toBe(before + 6)
  await page.evaluate(() => window.makerDocument.undo())
  await expect(mouth).toHaveText('Option 0')
  await page.evaluate(() => window.makerDocument.redo())
  await expect(mouth).toHaveText('Option 39')
  await page.setViewportSize({ width: 960, height: 540 })
  await mouth.click()
  expect(await popup.boundingBox()).toEqual({ x: 882, y: 203, width: 60, height: 256 })
  await options.nth(3).click()
  await expect(mouth).toHaveText('Option 3')
  expect(await revision()).toBe(before + 9)
  await brow.click()
  // The supplied menu exchanges IDs five and six.
  await expect(options.nth(5)).toHaveText('Option 6')
  await options.nth(5).click()
  expect(
    await page.evaluate(
      () =>
        window.makerDocument.selected!.writes.find((e) => e.field === 'status.eyebrowPtn')?.value,
    ),
  ).toBe(6)
  await button('Next eyebrow pattern').click()
  await expect(brow).toHaveText('Option 5')
})

test('matches eye pattern controls to menu IDs and reloads a live eye selection', async ({
  page,
}) => {
  await openMaker(page, false, false, 'empty', 'patterns')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const eye = button('Eye pattern')
  await expect(button('Eyes')).toHaveCount(0)
  await button('Eyebrows').click()
  await expect(page.getByRole('radio')).toHaveCount(0)
  expect(await eye.boundingBox()).toEqual({ x: 1764, y: 276, width: 120, height: 24 })
  await expect(eye).toHaveText('Option 0')
  // Menu rows in this user archive run from ID 32 to ID 0.
  await button('Next eye pattern').click()
  await expect(eye).toHaveText('Option 32')
  await eye.click()
  const popup = page.getByRole('listbox')
  const options = popup.getByRole('option')
  await expect(options).toHaveCount(33)
  await expect(options).toHaveText(Array.from({ length: 33 }, (_, i) => 'Option ' + (32 - i)))
  expect(await popup.boundingBox()).toEqual({ x: 1764, y: 298, width: 120, height: 512 })
  await expect(page.getByRole('scrollbar')).toHaveAttribute('aria-valuemax', '412')
  await expect(options.nth(7)).toHaveText('Option 25')
  await options.nth(7).click()
  await expect(eye).toHaveText('Option 25')
  await button('Next eye pattern').click()
  await expect(eye).toHaveText('Option 24')
  await page.evaluate(() => window.makerDocument.undo())
  await expect(eye).toHaveText('Option 25')
  await page.evaluate(() => window.makerDocument.redo())
  await expect(eye).toHaveText('Option 24')
  const result = await page.evaluate(async () => {
    const item = window.makerDocument.selected!
    const { snapshot, changes, run } = window.runtime
    const signal = new AbortController().signal
    const { copy } = await run(
      { kind: 'copy', source: item.asset.source, edits: changes(item) },
      signal,
    )
    const { asset } = await run({ kind: 'open', source: snapshot(copy), name: 'Eyes.png' }, signal)
    const path = '/web/legacy/maker.js'
    const { sharesMakerAssembly }: typeof import('../src/web/legacy/maker') = await import(path)
    return {
      edits: changes(item),
      enabled: await sharesMakerAssembly(item.asset, asset, signal, { face: true, eyes: true }),
      disabled: await sharesMakerAssembly(item.asset, asset, signal, { face: true }),
      selected: asset.fields.find((f) => f.id === 'status.eyesPtn')?.value,
    }
  })
  expect(result).toEqual({
    edits: [{ field: 'status.eyesPtn', value: 24 }],
    enabled: true,
    disabled: false,
    selected: 24,
  })
})

test('binds eye and eyebrow controls to independent foreground settings and shape edits', async ({
  page,
}) => {
  await openMaker(page, false, false, 'empty', 'foreground')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const radio = (name: string) => page.getByRole('radio', { name, exact: true })
  const group = page.getByRole('radiogroup')
  const value = () => page.evaluate(() => window.makerDocument.revision)
  const bounds = async (label: string, y: number) => {
    await expect(group).toHaveAccessibleName(label)
    const labels = group.locator('label')
    for (const [index, x, width] of [
      [0, 324, 132],
      [1, 456, 80],
      [2, 536, 64],
    ] as const) {
      expect(await labels.nth(index).boundingBox()).toEqual({ x, y, width, height: 24 })
      expect(await labels.nth(index).getByRole('radio').boundingBox()).toEqual({
        x,
        y,
        width: 24,
        height: 24,
      })
    }
  }
  for (const [label, y, n] of [
    ['Eye shape', 296, 14],
    ['Eyebrows', 256, 5],
    ['Eyes', 336, 0],
  ] as const) {
    expect(await button(label).boundingBox()).toEqual({ x: 4, y, width: 120, height: 32 })
    await button(label).click()
    const panel = page.getByRole('region', { name: label, exact: true })
    const sliders = panel.getByRole('slider')
    await expect(sliders).toHaveCount(n)
    for (let i = 0; i < n; ++i)
      expect(await sliders.nth(i).boundingBox()).toEqual({
        x: 324,
        y: 104 + 36 * i,
        width: 144,
        height: 20,
      })
    if (n) {
      const last = panel.getByRole('textbox').last()
      await last.fill('75')
      await last.press('Enter')
      await expect(last).toHaveValue('75')
    }
    if (label === 'Eyebrows') {
      await bounds('Brows in front of hair', 390)
      await expect(radio('On')).toBeChecked()
      const saved = await value()
      await radio('On').press('a')
      await expect(radio('Off')).toBeFocused()
      await expect(radio('On')).toBeChecked()
      expect(await value()).toBe(saved)
      await group.getByText('Off', { exact: true }).click()
      await expect(radio('Off')).toBeChecked()
    }
  }
  await bounds('Eyes in front of hair', 658)
  await expect(radio('Use configuration')).toBeChecked()
  const before = await value()
  await radio('Use configuration').click()
  expect(await value()).toBe(before)
  await radio('Use configuration').press('ArrowRight')
  await expect(radio('Off')).toBeFocused()
  await expect(radio('Use configuration')).toBeChecked()
  expect(await value()).toBe(before)
  await page.keyboard.press('Enter')
  await expect(radio('Off')).toBeChecked()
  await radio('Off').press('ArrowDown')
  await expect(radio('Off')).toBeChecked()
  expect(await value()).toBe(before + 1)
  await radio('Off').press('d')
  await expect(radio('On')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(radio('Off')).toBeChecked()
  expect(await value()).toBe(before + 1)
  await page.keyboard.press('Enter')
  await expect(radio('On')).toBeChecked()
  expect(await value()).toBe(before + 2)
  await page.evaluate(() => window.makerDocument.undo())
  await expect(radio('Off')).toBeChecked()
  await page.evaluate(() => window.makerDocument.redo())
  await expect(radio('On')).toBeChecked()
  await page.setViewportSize({ width: 960, height: 540 })
  await expect
    .poll(() => radio('On').boundingBox())
    .toEqual({ x: 268, y: 329, width: 12, height: 12 })
  await button('Eyebrows').click()
  await expect(radio('Off')).toBeChecked()
  await button('All shapes').click()
  await expect(page.getByRole('textbox', { name: 'Outer eyebrow shape (%)' })).toHaveValue('75')
  await expect(page.getByRole('textbox', { name: 'Outer corner height (%)' })).toHaveValue('75')
  const result = await page.evaluate(async () => {
    const item = window.makerDocument.selected!
    const { snapshot, changes, run } = window.runtime
    const signal = new AbortController().signal
    const path = '/web/legacy/maker.js'
    const { sharesMakerAssembly, loadMakerForeground }: typeof import('../src/web/legacy/maker') =
      await import(path)
    const config = new File(
      [
        '<System><Etc><ForegroundEyes>true</ForegroundEyes><ForegroundEyebrow>false</ForegroundEyebrow></Etc></System>',
      ],
      'system.xml',
    )
    const { copy } = await run(
      { kind: 'copy', source: item.asset.source, edits: changes(item) },
      signal,
    )
    const { asset } = await run(
      { kind: 'open', source: snapshot(copy), name: 'Edited.png' },
      signal,
    )
    return {
      config: await loadMakerForeground(config, signal),
      bound: await sharesMakerAssembly(item.asset, asset, signal, {
        face: true,
        eyes: true,
        foreground: true,
      }),
      frozen: await sharesMakerAssembly(item.asset, asset, signal, { face: true, eyes: true }),
      values: ['f23', 'f37', 'face.foregroundEyebrow', 'face.foregroundEyes'].map(
        (id) => asset.fields.find((f) => f.id === id)?.value,
      ),
    }
  })
  expect(result).toEqual({
    config: { eyes: true, brows: false },
    bound: true,
    frozen: false,
    values: [0.75, 0.75, 1, 2],
  })
})

for (const unlock of [false, true]) {
  test(
    'edits both highlight positions and pupil controls with ' +
      (unlock ? 'extended' : 'stock') +
      ' ranges',
    async ({ page }) => {
      await openMaker(page, unlock, false, 'empty', 'foreground', true)
      await page.getByRole('button', { name: 'Eyes', exact: true }).click()
      const radio = (name: string) => page.getByRole('radio', { name, exact: true })
      await radio('Use configuration').press('ArrowUp')
      await expect(page.getByRole('slider', { name: 'Pupil height' })).toBeFocused()
      await radio('Off').press('ArrowUp')
      await expect(page.getByRole('textbox', { name: 'Pupil height (%)' })).toBeFocused()
      await radio('On').press('ArrowUp')
      await expect(page.getByRole('button', { name: 'Reset' }).last()).toBeFocused()
      const rows = [
        'Upper highlight Y',
        'Lower highlight Y',
        'Pupil spacing',
        'Pupil position Y',
        'Pupil width',
        'Pupil height',
      ]
      const input = (i: number) =>
        page.getByRole('textbox', { name: rows[i] + ' (%)', exact: true })
      for (const [i, name] of rows.entries()) {
        const y = [426, 462, 508, 544, 580, 616][i]!
        const bar = page.getByRole('slider', { name, exact: true })
        expect(await bar.boundingBox()).toEqual({ x: 324, y, width: 144, height: 20 })
        expect(await input(i).boundingBox()).toEqual({ x: 492, y: y - 2, width: 40, height: 24 })
        await expect(bar).toHaveAttribute('aria-valuemax', unlock ? '200' : '100')
        await input(i).fill(['25', '75', '-8', '270', '40', '60'][i]!)
        await input(i).press('Enter')
      }
      await expect(input(2)).toHaveValue(unlock ? '-8' : '0')
      await expect(input(3)).toHaveValue(unlock ? '270' : '100')
      await expect(page.getByRole('slider', { name: 'Pupil position Y' })).toHaveAttribute(
        'aria-valuemax',
        unlock ? '300' : '100',
      )
      await page
        .getByRole('group', { name: 'Pupil width', exact: true })
        .getByRole('button')
        .click()
      await expect(input(4)).toHaveValue(unlock ? '88' : '87')
      await page.evaluate(() => window.makerDocument.undo())
      await expect(input(4)).toHaveValue('40')
      await page.evaluate(() => window.makerDocument.redo())
      await expect(input(4)).toHaveValue(unlock ? '88' : '87')
      expect(await page.getByRole('radiogroup').boundingBox()).toEqual({
        x: 148,
        y: 652,
        width: 456,
        height: 36,
      })
      const result = await page.evaluate(async () => {
        const item = window.makerDocument.selected!
        const { snapshot, changes, run } = window.runtime
        const signal = new AbortController().signal
        const path = '/web/legacy/maker.js'
        const { sharesMakerAssembly }: typeof import('../src/web/legacy/maker') = await import(path)
        const edits = changes(item)
        const { copy } = await run({ kind: 'copy', source: item.asset.source, edits }, signal)
        const { asset } = await run(
          { kind: 'open', source: snapshot(copy), name: 'Edited.png' },
          signal,
        )
        return {
          live: await sharesMakerAssembly(item.asset, asset, signal, {
            face: true,
            eyes: true,
            pupils: true,
          }),
          frozen: await sharesMakerAssembly(item.asset, asset, signal, { face: true, eyes: true }),
          values: edits.map(({ field }) => asset.fields.find((f) => f.id === field)?.value),
        }
      })
      expect(result).toEqual({
        live: true,
        frozen: false,
        values: [0.25, 0.75, unlock ? -0.08 : 0, unlock ? 2.7 : 1, 0.875, 0.6].map(Math.fround),
      })
    },
  )
}
test('expands gaze and head controls with the native menu order and independent amounts', async ({
  page,
}) => {
  await openMaker(page, true, false, 'gallery', 'tracking', true)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const eyes = button('Gaze'),
    neck = button('Head direction')
  const gaze = page.getByRole('slider', { name: 'Gaze amount' })
  const turn = page.getByRole('slider', { name: 'Head turn amount' })
  const popup = page.getByRole('listbox')
  const options = popup.getByRole('option')
  const layout = async (a: number, b: number) => {
    expect(await eyes.boundingBox()).toEqual({ x: 1764, y: 488, width: 120, height: 24 })
    expect(await neck.boundingBox()).toEqual({ x: 1764, y: 532 + 44 * a, width: 120, height: 24 })
    await expect(gaze).toHaveCount(a)
    await expect(turn).toHaveCount(b)
    if (a) expect(await gaze.boundingBox()).toEqual({ x: 1744, y: 534, width: 160, height: 16 })
    if (b)
      expect(await turn.boundingBox()).toEqual({ x: 1744, y: 578 + 44 * a, width: 160, height: 16 })
    expect(await button('Next background').boundingBox()).toEqual({
      x: 1888,
      y: 868 + 44 * (a + b),
      width: 24,
      height: 24,
    })
  }
  await layout(0, 0)
  await expect(eyes).toHaveText('Track 0')
  await expect(neck).toHaveText('Track 0')
  // Only the eye list has its display rows reversed in this archive.
  await button('Next gaze').click()
  await expect(eyes).toHaveText('Track 9')
  await eyes.click()
  await expect(options).toHaveCount(10)
  await expect(options).toHaveText(Array.from({ length: 10 }, (_, i) => 'Track ' + (9 - i)))
  expect(await popup.boundingBox()).toEqual({ x: 1764, y: 510, width: 120, height: 280 })
  await expect(options.first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(eyes).toHaveText('Track 8')
  await layout(1, 0)
  await neck.click()
  await expect(options).toHaveCount(11)
  await expect(options).toHaveText(Array.from({ length: 11 }, (_, i) => 'Track ' + i))
  expect(await popup.boundingBox()).toEqual({ x: 1764, y: 598, width: 120, height: 308 })
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Escape')
  await expect(neck).toBeFocused()
  await expect(neck).toHaveText('Track 0')
  await neck.click()
  await popup.getByRole('option', { name: 'Track 6', exact: true }).click()
  await layout(1, 1)
  await turn.press('ArrowLeft')
  await expect(turn).toHaveAttribute('aria-valuenow', '90')
  await gaze.dispatchEvent('wheel', { deltaY: -100, cancelable: true })
  await expect(gaze).toHaveAttribute('aria-valuenow', '99')
  await page.mouse.move(1770, 542)
  await page.mouse.down()
  // At fractional desktop scaling the last event can land on either side
  // of the 40% boundary. Check the precise sample as well as a point inside it.
  await gaze.evaluate((node) => {
    node.addEventListener('pointermove', (event) => {
      node.setAttribute('data-sample', String((event as PointerEvent).clientX))
    })
  })
  await page.mouse.move(1809, 542, { steps: 3 })
  const sample = Number(await gaze.getAttribute('data-sample'))
  expect(Math.round(sample)).toBe(1809)
  const rate = Math.fround((sample - 1749) / 150)
  expect(await page.evaluate(() => window.makerDocument.preview?.value)).toBe(rate)
  await expect(gaze).toHaveAttribute('aria-valuenow', String(Math.trunc(Math.fround(rate * 100))))
  await page.mouse.move(1810, 542)
  await expect(gaze).toHaveAttribute('aria-valuenow', '40')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(gaze).toHaveAttribute('aria-valuenow', '99')
  await button('Previous gaze').click()
  await layout(0, 1)
  await page.evaluate(() => window.makerDocument.undo())
  await layout(1, 1)
  await expect(gaze).toHaveAttribute('aria-valuenow', '99')
  await expect(turn).toHaveAttribute('aria-valuenow', '90')
  await page.evaluate(() => window.makerDocument.redo())
  await layout(0, 1)
  await button('Preview controls').click()
  await expect(eyes).toHaveCount(0)
  await button('Preview controls').click()
  await layout(0, 1)
})
