import { locateZipEntry, readZipDirectory } from '../src/assets/zip'
import { readZipEntry, ZipDeflateUnavailableError } from '../src/assets/zipContent'
import { blobSource } from '../src/io/source'

async function check(blob: Blob) {
  const source = blobSource(blob)
  let nativeDeflate = false
  try {
    nativeDeflate = Boolean(new DecompressionStream('deflate-raw'))
  } catch (error) {
    if (!(
      error instanceof TypeError ||
      error instanceof ReferenceError ||
      (error instanceof DOMException && error.name === 'NotSupportedError')
    ))
      throw error
  }
  const { entries, zip64 } = await readZipDirectory(source)
  const results = []
  for (const entry of entries) {
    const { payload } = await locateZipEntry(source, entry)
    let status: string
    try {
      const bytes = await readZipEntry(source, entry)
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
      status = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
    } catch (error) {
      if (error instanceof ZipDeflateUnavailableError) status = 'raw-deflate-unavailable'
      else if (error instanceof Error && error.message.includes('CRC-32 mismatch'))
        status = 'crc-mismatch'
      else throw error
    }
    results.push({ name: entry.name, packed: payload.length, status })
  }
  return { nativeDeflate, zip64, results }
}

globalThis.onmessage = ({ data }: MessageEvent<Blob>) => {
  void check(data).then(
    (result) => postMessage(result),
    (error) => postMessage({ error: String(error) }),
  )
}
