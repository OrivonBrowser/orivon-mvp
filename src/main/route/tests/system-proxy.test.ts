import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cachingProxyProbe } from '../../../broker/transport/proxy-probe.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../../protocols/installed-names.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { setSystemProxyProbe, systemProxyFor, systemProxyForApp, systemProxyForEngineName } from '../system-proxy.js'

afterEach(() => { setSystemProxyProbe(undefined) })

// T20 asks the system's proxy through this, never the default session, which is the tunnel's while the whole browser is on it.
describe('the question T20 asks', () => {
  it('is answered by the session that only follows the system, so a tunnel on the default session does not refuse every unrouted app', async () => {
    setSystemProxyProbe(async () => 'DIRECT')
    const probe = cachingProxyProbe(async (url) => await systemProxyFor(url))
    expect(await probe('https://peer.example/')).toBe(false)
  })

  it('still says "a proxy applies" when the system has one', async () => {
    setSystemProxyProbe(async () => 'PROXY corp.example:3128')
    const probe = cachingProxyProbe(async (url) => await systemProxyFor(url))
    expect(await probe('https://peer.example/')).toBe(true)
  })

  it('fails closed before the session exists: a question that cannot be asked counts as a proxy', async () => {
    const probe = cachingProxyProbe(async (url) => await systemProxyFor(url))
    expect(await probe('https://peer.example/')).toBe(true)
  })
})

// A name the verifier serves is never put to the session that stays on the system's own config: its script could resolve it or send it anywhere.
describe('the question T20 asks about a name the verifier serves', () => {
  const NAME = 'https://fixture.eth/'

  it('goes to the session that holds the copy of the system\'s settings, and never to the one that only follows the system', async () => {
    const ordinary = vi.fn(async () => 'PROXY corp.example:3128')
    const routed = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary, routed)
    const probe = cachingProxyProbe(async (url) => await systemProxyFor(url))
    expect(await probe(NAME)).toBe(false)
    expect(await probe('https://FIXTURE.ETH./')).toBe(false)
    expect(ordinary).not.toHaveBeenCalled()
    expect(routed).toHaveBeenCalledTimes(2)
    expect(await probe('https://peer.example/')).toBe(true)
    expect(ordinary).toHaveBeenCalledExactlyOnceWith('https://peer.example/')
  })

  it('says "a proxy applies" when the copy\'s session cannot answer for the name, without having been asked', async () => {
    const ordinary = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary, async () => { throw new Error('the session would hand the name to the system\'s script') })
    const probe = cachingProxyProbe(async (url) => await systemProxyFor(url))
    expect(await probe(NAME)).toBe(true)
    expect(ordinary).not.toHaveBeenCalled()
  })

  it('fails closed before the copy\'s session exists, though the ordinary question can already be asked', async () => {
    const ordinary = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary)
    const probe = cachingProxyProbe(async (url) => await systemProxyFor(url))
    expect(await probe(NAME)).toBe(true)
    expect(await probe('https://peer.example/')).toBe(false)
    expect(ordinary).toHaveBeenCalledExactlyOnceWith('https://peer.example/')
  })
})

// A namespace an installed resolver claims in the run is not mapped until the next start, so the name is the verifier's by claim and
// any other name to Chromium: the session that only follows the system would hand it to the system's script, and the copy's session
// is not for it either (it knows only the suffixes the launch mapped).
describe('the question T20 asks about a name that is claimed and not yet mapped', () => {
  const PENDING = 'pendingns'

  beforeEach(() => { BUILTIN_ADDRESSES.claimNamespaces(installedNamesDescriptor([`.${PENDING}`])) })
  afterEach(() => { BUILTIN_ADDRESSES.claimNamespaces(undefined) })

  it('is refused without being put to either session, in every spelling of the name', async () => {
    const ordinary = vi.fn(async () => 'DIRECT')
    const routed = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary, routed)
    for (const url of [`https://site.${PENDING}/`, `https://SITE.${PENDING.toUpperCase()}:8443/`, `http://site.${PENDING}./`, `https://site.${PENDING}../`, `https://a..${PENDING}/`, `https://site.${PENDING}..x/`]) {
      await expect(systemProxyFor(url), url).rejects.toThrow('not asked')
    }
    expect(ordinary).not.toHaveBeenCalled()
    expect(routed).not.toHaveBeenCalled()
  })

  it('counts as a proxy to every asker that is not an app\'s call, such as the name relay', async () => {
    setSystemProxyProbe(async () => 'DIRECT', async () => 'DIRECT')
    const probe = cachingProxyProbe(async (url) => await systemProxyFor(url))
    expect(await probe(`https://site.${PENDING}:443/`)).toBe(true)
  })

  it('is refused before the sessions exist as well, and the ordinary hosts around it are still asked', async () => {
    await expect(systemProxyFor(`https://site.${PENDING}/`)).rejects.toThrow('not asked')
    const ordinary = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary, async () => 'DIRECT')
    for (const url of [`https://${PENDING}.example/`, `https://site.${PENDING}x.example/`, 'https://peer.example/']) expect(await systemProxyFor(url), url).toBe('DIRECT')
    expect(ordinary).toHaveBeenCalledTimes(3)
  })

  it('is asked again once the claim is gone', async () => {
    const ordinary = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary)
    BUILTIN_ADDRESSES.claimNamespaces(undefined)
    expect(await systemProxyFor(`https://site.${PENDING}/`)).toBe('DIRECT')
    expect(ordinary).toHaveBeenCalledOnce()
  })
})

// The table of top-level domains decides which names the chain answers, so it is the table that keeps a name from the system's script: a
// launch table knows only what it mapped, and a row that was revoked or a domain no resolver claims yet is still on the integration path.
describe('the question about a name on the integration path', () => {
  const NAME = 'https://shop.foo:443/'

  beforeEach(() => { NAME_ROUTER.setGroups([{ key: '.foo', rows: [{ kind: 'integration', id: 'resolver', state: 'revoked' }] }]) })
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('is put to no session, however the name is spelt and though the launch table holds no such name', async () => {
    const ordinary = vi.fn(async () => 'DIRECT')
    const routed = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary, routed)
    for (const url of [NAME, 'https://SHOP.FOO/', 'http://shop.foo./', 'https://shop.foo../', 'https://a..foo/', 'https://sub.sub.shop.foo:8443/', 'https://sub.name.ipfs.orivon:443/']) {
      await expect(systemProxyFor(url), url).rejects.toThrow('integration path')
    }
    expect({ ordinary: ordinary.mock.calls.length, routed: routed.mock.calls.length }).toEqual({ ordinary: 0, routed: 0 })
  })

  it('counts as a proxy for T20, so an app\'s call is denied before a script of the system can see the name', async () => {
    const ordinary = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary, async () => 'DIRECT')
    expect(await cachingProxyProbe(async (url) => await systemProxyFor(url))(NAME)).toBe(true)
    expect(ordinary).not.toHaveBeenCalled()
  })

  it('still asks about an address, and about every host the table leaves to the engine', async () => {
    const ordinary = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary)
    for (const url of ['https://93.184.216.34/', 'https://[2606:2800:220:1::1]:8443/', 'https://peer.example/', 'https://foo.example/']) expect(await systemProxyFor(url), url).toBe('DIRECT')
    expect(ordinary).toHaveBeenCalledTimes(4)
  })

  it('is asked of the session that follows the system when the chain released the name to the engine: the engine asks the computer\'s setting by name too', async () => {
    const ordinary = vi.fn(async () => 'PROXY corp.example:3128')
    const routed = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary, routed)
    expect(await systemProxyForEngineName(NAME)).toBe('PROXY corp.example:3128')
    expect(ordinary).toHaveBeenCalledExactlyOnceWith(NAME)
    expect(routed).not.toHaveBeenCalled()
  })

  it('is never answered for a name the launch maps or a resolver claims, whose lookup the engine cannot make in this run', async () => {
    const ordinary = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary)
    BUILTIN_ADDRESSES.claimNamespaces(installedNamesDescriptor(['.pendingns']))
    try {
      for (const url of ['https://vitalik.eth/', 'https://site.pendingns/', 'https://x.ipfs.orivon/']) await expect(systemProxyForEngineName(url), url).rejects.toThrow('not asked')
    } finally {
      BUILTIN_ADDRESSES.claimNamespaces(undefined)
    }
    expect(ordinary).not.toHaveBeenCalled()
  })

  it('cannot be asked before the session exists', async () => {
    await expect(systemProxyForEngineName(NAME)).rejects.toThrow('cannot be asked yet')
  })
})

// An app whose grant covers every public name asks for a name that is claimed and not yet mapped. T20 must not end that call in a
// refusal of its own (a name that does not exist ends in the resolver's), or the app tells which namespaces are installed.
describe('the question T20 asks for an app\'s call about a name that is claimed and not yet mapped', () => {
  const PENDING = 'pendingns'
  const GENERIC = 'https://example.com/'

  beforeEach(() => { BUILTIN_ADDRESSES.claimNamespaces(installedNamesDescriptor([`.${PENDING}`])) })
  afterEach(() => { BUILTIN_ADDRESSES.claimNamespaces(undefined) })

  it('is answered as for any public name, and the name goes to neither session', async () => {
    const ordinary = vi.fn(async (_url: string) => 'DIRECT')
    const routed = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary, routed)
    for (const url of [`https://site.${PENDING}:443/`, `https://SITE.${PENDING.toUpperCase()}:8443/`, `https://site.${PENDING}../`, `https://a..${PENDING}/`]) {
      expect(await systemProxyForApp(url), url).toBe('DIRECT')
    }
    expect(ordinary.mock.calls.map(([url]) => url)).toEqual(Array(4).fill(GENERIC))
    expect(routed).not.toHaveBeenCalled()
  })

  it('says "a proxy applies" when the system has one, as it does for a name that does not exist', async () => {
    setSystemProxyProbe(async () => 'PROXY corp.example:3128')
    const probe = cachingProxyProbe(async (url) => await systemProxyForApp(url))
    expect(await probe(`https://site.${PENDING}:443/`)).toBe(true)
    expect(await probe('https://gone.example:443/')).toBe(true)
  })

  it('says "no proxy" when the system has none, so the call goes on to the resolver', async () => {
    setSystemProxyProbe(async () => 'DIRECT')
    const probe = cachingProxyProbe(async (url) => await systemProxyForApp(url))
    expect(await probe(`https://site.${PENDING}:443/`)).toBe(false)
    expect(await probe('https://gone.example:443/')).toBe(false)
  })

  it('fails closed before the session exists, like any other name', async () => {
    const probe = cachingProxyProbe(async (url) => await systemProxyForApp(url))
    expect(await probe(`https://site.${PENDING}:443/`)).toBe(true)
  })

  it('asks every other name as `systemProxyFor` does, a name the verifier serves of the session that holds the copy', async () => {
    const ordinary = vi.fn(async () => 'PROXY corp.example:3128')
    const routed = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary, routed)
    expect(await systemProxyForApp('https://fixture.eth/')).toBe('DIRECT')
    expect(await systemProxyForApp('https://peer.example/')).toBe('PROXY corp.example:3128')
    expect(routed).toHaveBeenCalledExactlyOnceWith('https://fixture.eth/')
    expect(ordinary).toHaveBeenCalledExactlyOnceWith('https://peer.example/')
  })

  it('leaves the other askers\' answer as it is: the name is refused to them without a question', async () => {
    setSystemProxyProbe(async () => 'DIRECT', async () => 'DIRECT')
    await expect(systemProxyFor(`https://site.${PENDING}/`)).rejects.toThrow('not asked')
  })
})

// The two rules meet for a name the table puts on the integration path while the launch has not mapped its namespace: an app's call asks about it as
// about any public name, so it cannot tell the namespace from one that does not exist, and no script of the system is run with the name.
describe('the question T20 asks for an app\'s call about a name on the integration path', () => {
  const PENDING = 'pendingns'

  beforeEach(() => {
    BUILTIN_ADDRESSES.claimNamespaces(installedNamesDescriptor([`.${PENDING}`]))
    NAME_ROUTER.setGroups([
      { key: `.${PENDING}`, rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] },
      { key: '.foo', rows: [{ kind: 'integration', id: 'other', state: 'revoked' }] }
    ])
  })
  afterEach(() => {
    BUILTIN_ADDRESSES.claimNamespaces(undefined)
    NAME_ROUTER.setGroups([])
  })

  it('is the question about any public name when the name is claimed and not yet mapped, and the name goes to no session', async () => {
    const ordinary = vi.fn(async (_url: string) => 'DIRECT')
    const routed = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary, routed)
    expect(await systemProxyForApp(`https://shop.${PENDING}/`)).toBe('DIRECT')
    expect(ordinary.mock.calls.map(([url]) => url)).toEqual(['https://example.com/'])
    expect(routed).not.toHaveBeenCalled()
  })

  it('is refused without a question for every other name on the integration path', async () => {
    const ordinary = vi.fn(async () => 'DIRECT')
    const routed = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary, routed)
    await expect(systemProxyForApp('https://shop.foo/')).rejects.toThrow('integration path')
    expect({ ordinary: ordinary.mock.calls.length, routed: routed.mock.calls.length }).toEqual({ ordinary: 0, routed: 0 })
  })
})
