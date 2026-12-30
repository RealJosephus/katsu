import { expect, it } from 'vitest'
import { readForegroundSettings } from '../../src/formats/kk/foreground'
import { memorySource, smallFileLimit } from '../../src/io/source'

const xml = (text: string) => memorySource(new TextEncoder().encode(text))

it('reads only direct Etc flags and preserves independent host defaults', async () => {
  const values = await readForegroundSettings(
    xml(
      '<?xml version="1.0" encoding="utf-8"?><System>' +
        '<Sound><ForegroundEyes>False</ForegroundEyes></Sound>' +
        '<Etc><Other><ForegroundEyebrow>True</ForegroundEyebrow></Other>' +
        '<ForegroundEyes> t<![CDATA[Ru]]>e </ForegroundEyes></Etc></System>',
    ),
  )
  expect(values).toEqual({ eyes: true, brows: false })
  expect(
    await readForegroundSettings(
      xml(
        '<System><Etc><ForegroundEyebrow>True</ForegroundEyebrow><ForegroundEyes>False</ForegroundEyes></Etc></System>',
      ),
    ),
  ).toEqual({ eyes: false, brows: true })
  expect(await readForegroundSettings(xml('<System><Etc/></System>'))).toEqual({
    eyes: false,
    brows: false,
  })
})

it('rejects ambiguous, invalid, oversized and cancelled configurations', async () => {
  for (const text of [
    '<!DOCTYPE System><System><Etc/></System>',
    '<?xml version="1.0" encoding="gbk"?><System><Etc/></System>',
    '<Other><Etc/></Other>',
    '<System><Misc><Etc/></Misc></System>',
    '<System><Etc/><Etc/></System>',
    '<System><Etc><ForegroundEyes>1</ForegroundEyes></Etc></System>',
    '<System><Etc><ForegroundEyes><X/>True</ForegroundEyes></Etc></System>',
    '<System><Etc><ForegroundEyes>True</ForegroundEyes><ForegroundEyes>False</ForegroundEyes></Etc></System>',
    '<System><Etc></System>',
  ])
    await expect(readForegroundSettings(xml(text))).rejects.toThrow()
  const file = xml('<System><Etc/></System>')
  await expect(readForegroundSettings({ ...file, size: smallFileLimit + 1 })).rejects.toThrow(
    'Oversized',
  )
  await expect(readForegroundSettings(file, AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
})
