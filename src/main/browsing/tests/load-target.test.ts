import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { claimIpfsAndSwarm } from '../../../protocols/tests/package-schemes.test-helpers.js'
import { loadTarget } from '../load-target.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const gateway = (url: string): string | undefined => (url.startsWith('https://site.eth.limo/') ? url.replace('site.eth.limo', 'site.eth') : undefined)
// A `.eth` name is its own origin while a name resolver of `.eth` is on the integration path; `ipfs://` is served while the IPFS package's claim is in the table.
beforeEach(() => { routeDomains('eth'); claimIpfsAndSwarm() })
afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]); routeNothing() })

describe('loadTarget', () => {
  it('loads a scheme address at the URL its protocol serves it at', () => {
    expect(loadTarget(`ipfs://${CID}/a`)).toEqual({ url: `https://ipfs.orivon/${CID}/a`, by: 'served' })
    expect(loadTarget('ipfs://vitalik.eth/x')).toEqual({ url: 'https://vitalik.eth/x', by: 'served' })
  })

  it('loads an address a scheme was claimed for at the URL its integration serves it at, and only while it is claimed', () => {
    expect(loadTarget('fixproto://hello/').by).toBe('as-written')
    BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'rfixproto', name: 'Fixture' } }])
    expect(loadTarget('fixproto://hello/')).toEqual({ url: 'https://fixproto.orivon/hello/', by: 'served' })
  })

  it('replaces a gateway address with the one it stands for, with its path, query and fragment', () => {
    expect(loadTarget('https://site.eth.limo/a?b=1#c', gateway)).toEqual({ url: 'https://site.eth/a?b=1#c', by: 'gateway' })
  })

  it('loads any other address as written, with or without a gateway', () => {
    for (const url of ['https://example.com/x', 'http://example.com/', 'https://vitalik.eth/', 'about:blank', 'not a url']) {
      expect(loadTarget(url)).toEqual({ url, by: 'as-written' })
      expect(loadTarget(url, gateway)).toEqual({ url, by: 'as-written' })
    }
  })

  it('serves a scheme address before it asks the gateway, and asks the gateway about nothing that is served', () => {
    const ask = vi.fn(gateway)
    expect(loadTarget(`ipfs://${CID}/`, ask).by).toBe('served')
    expect(ask).not.toHaveBeenCalled()
    loadTarget('https://example.com/', ask)
    expect(ask).toHaveBeenCalledExactlyOnceWith('https://example.com/')
  })
})
