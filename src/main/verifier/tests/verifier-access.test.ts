import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { holdForVerifier, namesVerifiedHost, prewarmVerifier, provideVerifierAccess } from '../verifier-access.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

describe('namesVerifiedHost', () => {
  it('is true for a .eth name typed bare, with a scheme, a port, a path or a query', () => {
    for (const typed of ['vitalik.eth', 'Vitalik.ETH', 'vitalik.eth/blog', 'https://vitalik.eth', 'https://app.vitalik.eth:8443/x?y=1#z', 'vitalik.eth?x', '  vitalik.eth  ']) {
      expect(namesVerifiedHost(typed), typed).toBe(true)
    }
  })

  it('is true for a scheme-address host', () => {
    expect(namesVerifiedHost('https://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.ipfs.orivon/')).toBe(true)
  })

  it('is false for an ipfs address: the scheme is the IPFS package\'s', () => {
    expect(namesVerifiedHost('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/')).toBe(false)
  })

  it('is false for a search, a site, a partial name and an empty box', () => {
    for (const typed of ['', '   ', 'cats', 'what is vitalik.eth', 'example.com', 'vitalik.e', 'https://example.com/vitalik.eth', 'eth', 'user@example.com', 'localhost:3000']) {
      expect(namesVerifiedHost(typed), typed).toBe(false)
    }
  })
})

describe('prewarmVerifier', () => {
  const start = vi.fn()
  beforeEach(() => {
    start.mockClear()
    provideVerifierAccess({ start, ready: async () => {} })
  })

  it('starts the host when the typed text names a .eth host', () => {
    prewarmVerifier('vitalik.eth')
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('leaves the host alone for anything else', () => {
    prewarmVerifier('weather in rome')
    prewarmVerifier('example.com')
    expect(start).not.toHaveBeenCalled()
  })

  it('asks for what would serve a Web3 address, with the tunnel choice of the tab, and for nothing on a Web2 one', () => {
    const warm = vi.fn()
    provideVerifierAccess({ start, ready: async () => {}, warm })
    prewarmVerifier('example.com')
    expect(warm).not.toHaveBeenCalled()
    prewarmVerifier('vitalik.eth', 'direct')
    expect(warm).toHaveBeenCalledWith('vitalik.eth', 'direct')
  })
})

describe('holdForVerifier', () => {
  it('starts the host and waits for it for a verifier-served url only', async () => {
    const start = vi.fn()
    const ready = vi.fn(async () => {})
    provideVerifierAccess({ start, ready })
    await holdForVerifier('https://example.com/')
    await holdForVerifier('not a url')
    expect(start).not.toHaveBeenCalled()
    await holdForVerifier('https://vitalik.eth/x')
    expect(start).toHaveBeenCalledTimes(1)
    expect(ready).toHaveBeenCalledTimes(1)
  })
})

describe('verifierServesName', () => {
  it('is false until something provides servesName, and then asks it', async () => {
    vi.resetModules()
    const fresh = await import('../verifier-access.js')
    expect(fresh.verifierServesName('vitalik.eth')).toBe(false)
    fresh.provideVerifierAccess({ start: () => {}, ready: async () => {} })
    expect(fresh.verifierServesName('vitalik.eth')).toBe(false)
    fresh.provideVerifierAccess({ start: () => {}, ready: async () => {}, servesName: (name) => name === 'vitalik.eth' })
    expect(fresh.verifierServesName('vitalik.eth')).toBe(true)
    expect(fresh.verifierServesName('other.eth')).toBe(false)
  })
})

describe('a top-level domain a resolver put on the integration path while the browser runs', () => {
  const start = vi.fn()
  /** The resolver above the engine row, or the engine row above the resolver, which Chromium's own networking answers first. */
  const feed = (order: 'resolver first' | 'engine first'): void => {
    const rows = [{ kind: 'integration', id: 'resolver', state: 'on' }, { kind: 'engine', id: 'engine', state: 'on' }] as const
    NAME_ROUTER.setGroups([{ key: '.ox', rows: order === 'resolver first' ? rows : [...rows].reverse() }])
  }
  beforeEach(() => {
    start.mockClear()
    provideVerifierAccess({ start, ready: async () => {} })
  })
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('is typed as a name the verifier serves, and no longer once the person puts the engine above the resolver', () => {
    expect(namesVerifiedHost('shop.ox')).toBe(false)
    feed('resolver first')
    expect(namesVerifiedHost('shop.ox')).toBe(true)
    expect(namesVerifiedHost('https://shop.ox/a?b#c')).toBe(true)
    feed('engine first')
    expect(namesVerifiedHost('shop.ox')).toBe(false)
  })

  it('starts the host for a typed name and for a url of its own, and for no other once the table says the engine takes it', async () => {
    feed('resolver first')
    prewarmVerifier('shop.ox')
    await holdForVerifier('https://shop.ox/')
    expect(start).toHaveBeenCalledTimes(2)
    feed('engine first')
    prewarmVerifier('shop.ox')
    await holdForVerifier('https://shop.ox/')
    expect(start).toHaveBeenCalledTimes(2)
  })
})
