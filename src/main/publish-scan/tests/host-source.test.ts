import { describe, expect, it, vi } from 'vitest'
import { MAX_FILE_BYTES, MAX_SCAN_MS } from '../limits.js'
import { hostScanSource } from '../host-source.js'
import type { ScanVerifier } from '../host-source.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const signal = new AbortController().signal

function verifier (overrides: Partial<ScanVerifier> = {}): ScanVerifier & { readonly folder: ReturnType<typeof vi.fn>, readonly get: ReturnType<typeof vi.fn> } {
  const folder = vi.fn(async () => ({ ok: true as const, kind: 'folder' as const, entries: [{ name: 'a.txt', kind: 'file' as const, size: 3 }], more: false }))
  const get = vi.fn(async () => ({ ok: true as const, bytes: new Uint8Array([1, 2, 3]) }))
  return { folder, get, verifierIpfsFolder: folder, verifierIpfsGet: get, ...overrides }
}

describe('how a scan reads a content id through the host', () => {
  it('asks for the root as no path, for the caller, with the bounds of a scan, and passes the page and the tab along', async () => {
    const host = verifier()
    const source = hostScanSource(host, 'https://app.example', CID, { origin: 'https://app.example', sender: 7 })
    expect(await source.folder('', signal)).toEqual({ ok: true, kind: 'folder', entries: [{ name: 'a.txt', kind: 'file', size: 3 }], more: false })
    expect(host.folder).toHaveBeenCalledWith('https://app.example', CID, undefined, MAX_SCAN_MS, 'https://app.example', signal, 7)
    expect(await source.file('docs/a.txt', signal)).toEqual({ ok: true, bytes: new Uint8Array([1, 2, 3]) })
    expect(host.get).toHaveBeenCalledWith('https://app.example', CID, 'docs/a.txt', MAX_FILE_BYTES, MAX_SCAN_MS, 'https://app.example', signal, 7)
  })

  it('gives a failure of the host as the failure a scan names, and any other word as unavailable', async () => {
    for (const failure of ['refused', 'limit', 'unverifiable', 'not-found'] as const) {
      const host = verifier({ verifierIpfsGet: async () => ({ ok: false, failure, reason: 'why' }), verifierIpfsFolder: async () => ({ ok: false, failure, reason: 'why' }) })
      const source = hostScanSource(host, 'p', CID)
      expect(await source.file('a', signal)).toEqual({ ok: false, failure })
      expect(await source.folder('a', signal)).toEqual({ ok: false, failure })
    }
    const down = verifier({ verifierIpfsGet: async () => ({ ok: false, failure: 'unavailable', reason: 'x' }) })
    expect(await hostScanSource(down, 'p', CID).file('a', signal)).toEqual({ ok: false, failure: 'unavailable' })
  })

  it('answers unavailable for a host that did not answer, and cancelled when the scan was stopped', async () => {
    const silent = verifier({ verifierIpfsGet: async () => { throw new Error('no answer') }, verifierIpfsFolder: async () => { throw new Error('no answer') } })
    expect(await hostScanSource(silent, 'p', CID).file('a', signal)).toEqual({ ok: false, failure: 'unavailable' })
    expect(await hostScanSource(silent, 'p', CID).folder('', signal)).toEqual({ ok: false, failure: 'unavailable' })
    const stopped = new AbortController()
    stopped.abort()
    expect(await hostScanSource(silent, 'p', CID).file('a', stopped.signal)).toEqual({ ok: false, failure: 'cancelled' })
    const refused = verifier({ verifierIpfsGet: async () => ({ ok: false, failure: 'unavailable', reason: 'x' }) })
    expect(await hostScanSource(refused, 'p', CID).file('a', stopped.signal)).toEqual({ ok: false, failure: 'cancelled' })
  })
})
