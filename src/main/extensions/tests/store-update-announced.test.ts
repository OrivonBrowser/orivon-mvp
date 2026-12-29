import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'

// A silent update is the download the update check described: the announced bytes, over https.
vi.mock('electron', () => ({ app: {}, net: {}, session: { defaultSession: {} }, powerMonitor: {}, protocol: {} }))

const BYTES = Buffer.from('Cr24\x02\0\0\0\x01\0\0\0\0\0\0\0k', 'binary')
const { setFetch } = await import('../../../../vendor/electron-chrome-web-store/src/browser/utils.js')
const { downloadExtensionFromURL } = await import('../../../../vendor/electron-chrome-web-store/src/browser/installer.js')

setFetch(async () => new Response(new Uint8Array(BYTES)))

/** `sha256` is what the check announced; the download is always BYTES. */
async function download (sha256?: string): Promise<unknown[]> {
  const installCrx = vi.fn(async () => {})
  const { generateId } = await import('../../../../vendor/electron-chrome-web-store/src/browser/id.js')
  const id = generateId(BYTES.subarray(16, 17).toString('base64'))
  await downloadExtensionFromURL('https://store.example/x.crx', '', () => {}, id, { installCrx, uninstall: async () => true }, undefined, { version: '2.0', ...(sha256 === undefined ? {} : { sha256 }) })
  return installCrx.mock.calls[0] as unknown[]
}

describe('an update download', () => {
  it('is handed on, with the announced version, when it has the announced hash or none was announced', async () => {
    const hash = createHash('sha256').update(BYTES).digest('hex')
    expect((await download(hash.toUpperCase()))[4]).toBe('2.0')
    expect((await download())[4]).toBe('2.0')
  })

  it('is refused when its bytes are not the announced ones', async () => {
    await expect(download('0'.repeat(64))).rejects.toThrow(/hash/)
  })
})
