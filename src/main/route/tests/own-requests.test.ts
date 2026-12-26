import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FoundDomain } from '../../../protocols/found-domains.js'
import { foundDomainsSubsystem } from '../tunnel-domains-subsystem.js'
import { anonymousFetch, fetchSigningInToNames, ownDirectSession, ownFetch, ownFetchForTab, ownRequestsSettled, ownRequestsTunnelled, ownRouteFor, ownSiteSession, setOwnRequests } from '../own-requests.js'

const ordinary = vi.fn(async () => new Response('ordinary'))
const tunnel = vi.fn(async () => new Response('tunnel'))
const direct = vi.fn(async () => new Response('direct'))
const SESSION = { name: 'system' }

function world (everywhere: boolean, off: readonly string[] = []): void {
  setOwnRequests({ everywhere: () => everywhere, isRouted: (origin) => !off.includes(origin), tunnel, direct, directSession: () => SESSION })
}
afterEach(() => { setOwnRequests(undefined); vi.clearAllMocks() })

describe('how Orivon\'s own requests leave', () => {
  it('as they always did while the whole browser is not on the tunnel, and before routes are running', async () => {
    expect(await (await ownFetch(ordinary)('https://api.example/x')).text()).toBe('ordinary')
    world(false)
    expect(await (await ownFetch(ordinary)('https://api.example/x')).text()).toBe('ordinary')
    expect(ownRequestsTunnelled()).toBe(false)
    expect(ownRouteFor('https://app.example')).toBe('ordinary')
    expect(ownDirectSession()).toBeUndefined()
    expect(tunnel).not.toHaveBeenCalled()
  })

  it('sends no cookie and keeps no copy for a request made with anonymousFetch, on any way out', async () => {
    const bare = { credentials: 'omit', cache: 'no-store' }
    const init = { headers: { accept: 'x' } }
    await anonymousFetch(ordinary)('https://api.example/x', init)
    expect(ordinary).toHaveBeenLastCalledWith('https://api.example/x', { ...init, ...bare })
    world(true)
    await anonymousFetch(ordinary)('https://api.example/x', init)
    expect(tunnel).toHaveBeenLastCalledWith('https://api.example/x', { ...init, ...bare })
  })

  it('through the tunnel while it is on, with the request and its init passed on', async () => {
    world(true)
    const init = { method: 'POST', body: 'x' }
    expect(await (await ownFetch(ordinary)('https://stats.example/v1', init)).text()).toBe('tunnel')
    expect(tunnel).toHaveBeenCalledWith('https://stats.example/v1', init)
    expect(ordinary).not.toHaveBeenCalled()
    expect(ownRequestsTunnelled()).toBe(true)
  })

  it('on the system\'s proxy for an origin set to off, and through the tunnel for any other', async () => {
    world(true, ['https://off.example'])
    expect(await (await ownFetch(ordinary, 'https://off.example')('https://off.example/manifest')).text()).toBe('direct')
    expect(await (await ownFetch(ordinary, 'https://on.example')('https://on.example/manifest')).text()).toBe('tunnel')
    expect(ownRouteFor('https://off.example')).toBe('direct')
    expect(ownRouteFor('https://on.example')).toBe('tunnel')
    expect(ownRouteFor()).toBe('tunnel')
    expect(ownDirectSession()).toBe(SESSION)
  })

  it('reads the setting again for every request, so a flip applies to the next one', async () => {
    let on = false
    setOwnRequests({ everywhere: () => on, isRouted: () => true, tunnel, direct, directSession: () => SESSION })
    const fetch = ownFetch(ordinary)
    expect(await (await fetch('https://a.example')).text()).toBe('ordinary')
    on = true
    expect(await (await fetch('https://a.example')).text()).toBe('tunnel')
  })
})

describe('a request of Orivon\'s own that the system\'s proxy answers by asking for a sign-in', () => {
  const signingIn = vi.fn(async () => new Response('signed in'))
  const world = (more: Partial<Parameters<typeof setOwnRequests>[0] & object> = {}): void => { setOwnRequests({ everywhere: () => false, isRouted: () => true, tunnel, signingIn, direct, directSession: () => SESSION, ...more }) }

  it.each([
    ['fails, as one for an https: address does', async () => { throw new Error('net::ERR_TUNNEL_CONNECTION_FAILED') }],
    ['ends at the proxy\'s own 407', async () => new Response('denied', { status: 407 })]
  ])('is made again by one that can give it, with all it carried, when it %s', async (_how, fails) => {
    world()
    const init = { method: 'POST', body: 'x' }
    expect(await (await ownFetch(fails)('https://api.example/x', init)).text()).toBe('signed in')
    expect(signingIn).toHaveBeenCalledWith('https://api.example/x', init)
  })

  it('is made once when it fails otherwise, was given up on, or passes', async () => {
    world()
    await expect(ownFetch(async () => { throw new Error('net::ERR_NAME_NOT_RESOLVED') })('https://api.example/x')).rejects.toThrow('NAME_NOT_RESOLVED')
    await expect(ownFetch(async () => { throw new Error('net::ERR_TUNNEL_CONNECTION_FAILED') })('https://api.example/x', { signal: AbortSignal.abort() })).rejects.toThrow('TUNNEL')
    expect(await (await ownFetch(ordinary)('https://api.example/x')).text()).toBe('ordinary')
    expect(signingIn).not.toHaveBeenCalled()
  })

  it('is never made outside the tunnel that carries it', async () => {
    world({ everywhere: () => true, tunnel: async () => { throw new Error('net::ERR_TUNNEL_CONNECTION_FAILED') } })
    await expect(ownFetch(ordinary)('https://api.example/x')).rejects.toThrow('TUNNEL')
    expect(signingIn).not.toHaveBeenCalled()
  })
})

describe('a request about an origin that is routed on its own, with the whole browser off the tunnel', () => {
  const profile = vi.fn(async () => new Response('through its route'))

  it('goes through that origin\'s route, and an origin with none keeps the ordinary way', async () => {
    setOwnRequests({ everywhere: () => false, isRouted: () => true, tunnel, direct, directSession: () => SESSION, through: async (origin) => origin === 'https://routed.eth' ? profile : undefined })
    expect(await (await ownFetch(ordinary, 'https://routed.eth')('https://routed.eth/.well-known/orivon.json')).text()).toBe('through its route')
    expect(profile).toHaveBeenCalledWith('https://routed.eth/.well-known/orivon.json', undefined)
    expect(await (await ownFetch(ordinary, 'https://plain.example')('https://plain.example/x')).text()).toBe('ordinary')
    expect(await (await ownFetch(ordinary)('https://api.example/x')).text()).toBe('ordinary')
  })

  it('is not made at all when the route cannot be had, and never falls back to the ordinary way', async () => {
    setOwnRequests({ everywhere: () => false, isRouted: () => true, tunnel, direct, directSession: () => SESSION, through: async () => { throw new Error('the tunnel profile could not be made ready') } })
    await expect(ownFetch(ordinary, 'https://routed.eth')('https://routed.eth/x')).rejects.toThrow(/could not be made ready/)
    expect(ordinary).not.toHaveBeenCalled()
  })

  it('gives a caller that makes its own requests the session of the website, and none for any other origin', async () => {
    const PROFILE = { name: 'tunnel-profile' }
    const siteSession = async (origin: string): Promise<object | undefined> => origin === 'https://routed.eth' ? PROFILE : undefined
    setOwnRequests({ everywhere: () => false, isRouted: () => true, tunnel, direct, directSession: () => SESSION, siteSession })
    expect(await ownSiteSession('https://routed.eth')).toBe(PROFILE)
    expect(await ownSiteSession('https://plain.example')).toBeUndefined()
    setOwnRequests(undefined)
    expect(await ownSiteSession('https://routed.eth')).toBeUndefined()
  })
})

describe('a request about a website with a tunnel of its own, with the whole browser on a tunnel', () => {
  const profile = vi.fn(async () => new Response('through its own tunnel'))
  const PROFILE = { name: 'proxy-profile' }

  it('goes through the website\'s own tunnel, not the default one that may be another', async () => {
    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel, direct, directSession: () => SESSION, through: async (origin) => origin === 'https://picked.example' ? profile : undefined })
    expect(await (await ownFetch(ordinary, 'https://picked.example')('https://picked.example/.well-known/orivon.json')).text()).toBe('through its own tunnel')
    expect(tunnel).not.toHaveBeenCalled()
    expect(await (await ownFetch(ordinary, 'https://follows.example')('https://follows.example/x')).text()).toBe('tunnel')
    expect(await (await ownFetch(ordinary)('https://api.example/x')).text()).toBe('tunnel')
  })

  it('is not made at all when its tunnel cannot be had, and never falls back to the default one', async () => {
    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel, direct, directSession: () => SESSION, through: async () => { throw new Error('the tunnel profile could not be made ready') } })
    await expect(ownFetch(ordinary, 'https://picked.example')('https://picked.example/x')).rejects.toThrow(/could not be made ready/)
    expect(tunnel).not.toHaveBeenCalled()
  })

  it('gives a caller that makes its own requests the session of the website', async () => {
    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel, direct, directSession: () => SESSION, siteSession: async (origin) => origin === 'https://picked.example' ? PROFILE : undefined })
    expect(await ownSiteSession('https://picked.example')).toBe(PROFILE)
    expect(await ownSiteSession('https://follows.example')).toBeUndefined()
  })
})

describe('where the name of a website with a tunnel of its own is looked up', () => {
  const tunnelled = (everywhere: boolean): void => {
    setOwnRequests({ everywhere: () => everywhere, isRouted: () => true, tunnel, direct, directSession: () => SESSION, siteTunnelled: (origin) => origin === 'https://picked.example' })
  }

  it('at the far end of its tunnel, with the whole browser off the tunnel too', () => {
    tunnelled(false)
    expect(ownRouteFor('https://picked.example')).toBe('tunnel')
    expect(ownRouteFor('https://plain.example')).toBe('ordinary')
    tunnelled(true)
    expect(ownRouteFor('https://picked.example')).toBe('tunnel')
  })
})

describe('a request made for a tab with a tunnel choice, about no website', () => {
  const profileFetch = vi.fn((kind: string) => async () => new Response(`profile ${kind}`))
  function tabWorld (everywhere = false, withProfile = true): void {
    setOwnRequests({ everywhere: () => everywhere, isRouted: () => true, tunnel, direct, directSession: () => SESSION, ...(withProfile ? { profileFetch } : {}) })
  }

  it('is made in the tunnel\'s profile session, whatever the whole browser is set to', async () => {
    for (const everywhere of [false, true]) {
      tabWorld(everywhere)
      expect(await (await ownFetchForTab(ordinary, 'nym')('https://suggest.example/?q=a')).text()).toBe('profile nym')
      expect(await (await ownFetchForTab(ordinary, 'socks5')('https://suggest.example/?q=a')).text()).toBe('profile socks5')
    }
    expect(ordinary).not.toHaveBeenCalled()
    expect(tunnel).not.toHaveBeenCalled()
  })

  it('is not made at all when there is no profile session to make it in, and never falls back to the ordinary way', async () => {
    tabWorld(false, false)
    await expect(ownFetchForTab(ordinary, 'nym')('https://suggest.example/?q=a')).rejects.toThrow(/tunnel/)
    setOwnRequests(undefined)
    await expect(ownFetchForTab(ordinary, 'socks5')('https://suggest.example/?q=a')).rejects.toThrow(/tunnel/)
    expect(ordinary).not.toHaveBeenCalled()
  })

  it('is the ordinary own request for a tab with no tunnel choice, or a direct one', async () => {
    tabWorld(true)
    expect(await (await ownFetchForTab(ordinary, undefined)('https://suggest.example/?q=a')).text()).toBe('tunnel')
    tabWorld(false)
    expect(await (await ownFetchForTab(ordinary, undefined)('https://suggest.example/?q=a')).text()).toBe('ordinary')
    expect(profileFetch).not.toHaveBeenCalled()
  })
})

describe('while the sessions are still following a change of the setting', () => {
  it('waits for them before deciding how to leave, and reads the setting after the wait', async () => {
    let on = false
    let done!: () => void
    const pending = new Promise<void>((resolve) => { done = resolve })
    setOwnRequests({ everywhere: () => on, isRouted: () => true, tunnel, direct, directSession: () => SESSION, settled: async () => { await pending } })
    const answer = ownFetch(ordinary)('https://a.example')
    on = true
    await Promise.resolve()
    expect(tunnel).not.toHaveBeenCalled()
    done()
    expect(await (await answer).text()).toBe('tunnel')
    expect(ordinary).not.toHaveBeenCalled()
  })

  it('refuses when they do not follow in time, in either direction, and sends nothing', async () => {
    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel, direct, directSession: () => SESSION, settled: async () => { await new Promise<void>(() => {}) }, settleMs: 20 })
    await expect(ownFetch(ordinary)('https://a.example')).rejects.toThrow('still being applied')
    await expect(ownRequestsSettled()).rejects.toThrow('still being applied')
    setOwnRequests({ everywhere: () => false, isRouted: () => true, tunnel, direct, directSession: () => SESSION, settled: async () => { await new Promise<void>(() => {}) }, settleMs: 20 })
    await expect(ownFetch(ordinary)('https://a.example')).rejects.toThrow('still being applied')
    expect(ordinary).not.toHaveBeenCalled()
    expect(tunnel).not.toHaveBeenCalled()
  })
})

describe('a name under a found domain asked for by Orivon itself', () => {
  const FOUND = 'http://shop.tunnelled/suggest?q=x'
  const record = (state: 'on' | 'off'): FoundDomain => ({ domain: '.tunnelled', carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 1, state })
  const found = (state: 'on' | 'off' = 'on') => ({ foundFor: (host: string): FoundDomain | undefined => host.endsWith('.tunnelled') ? record(state) : undefined })
  const carries = (kind: boolean) => (): boolean => kind
  const refusal = /name under a domain found for your proxy or for a tunnel integration opens only through it/

  it('is refused whenever it would leave any way but its carrier, and nothing is sent', async () => {
    setOwnRequests({ everywhere: () => false, isRouted: () => true, tunnel, direct, directSession: () => SESSION, ...found() })
    await expect(ownFetch(ordinary)(FOUND)).rejects.toThrow(refusal)
    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel, direct, directSession: () => SESSION, ...found(), carries: carries(false) })
    await expect(ownFetch(ordinary)(FOUND)).rejects.toThrow(refusal)
    setOwnRequests({ everywhere: () => true, isRouted: (origin) => origin !== 'https://off.example', tunnel, direct, directSession: () => SESSION, ...found(), carries: carries(true) })
    await expect(ownFetch(ordinary, 'https://off.example')(FOUND)).rejects.toThrow(refusal)
    expect(ordinary).not.toHaveBeenCalled()
    expect(tunnel).not.toHaveBeenCalled()
    expect(direct).not.toHaveBeenCalled()
  })

  it('goes through the tunnel when that tunnel is its carrier, and is asked which for the origin and the record', async () => {
    const asked: Array<readonly [string | undefined, string]> = []
    const only = (origin: string | undefined, entry: FoundDomain): boolean => { asked.push([origin, entry.domain]); return origin === undefined }
    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel, direct, directSession: () => SESSION, ...found(), carries: only })
    expect(await (await ownFetch(ordinary)(FOUND)).text()).toBe('tunnel')
    await expect(ownFetch(ordinary, 'https://other.example')(FOUND)).rejects.toThrow(refusal)
    expect(asked).toEqual([[undefined, '.tunnelled'], ['https://other.example', '.tunnelled']])
  })

  it('goes through the tunnel of a website that has one of its own, when that is the carrier', async () => {
    const profile = vi.fn(async () => new Response('through its route'))
    setOwnRequests({ everywhere: () => false, isRouted: () => true, tunnel, direct, directSession: () => SESSION, through: async () => profile, ...found(), carries: (origin) => origin === 'https://mine.example' })
    expect(await (await ownFetch(ordinary, 'https://mine.example')(FOUND)).text()).toBe('through its route')
    await expect(ownFetch(ordinary, 'https://nym.example')(FOUND)).rejects.toThrow(refusal)
    expect(profile).toHaveBeenCalledTimes(1)
  })

  it('is refused on the carrier too while the domain is switched off', async () => {
    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel, direct, directSession: () => SESSION, ...found('off'), carries: carries(true) })
    await expect(ownFetch(ordinary)(FOUND)).rejects.toThrow(refusal)
    expect(tunnel).not.toHaveBeenCalled()
  })

  it('is made for a tab with a tunnel choice only in that tunnel when it is the carrier, asked which for the choice and not for the default tunnel', async () => {
    const profile = vi.fn((kind: string) => async () => new Response(`profile ${kind}`))
    const asked: Array<readonly [string | undefined, string | undefined]> = []
    const carriesOnly = (carrier: string) => (origin: string | undefined, _entry: FoundDomain, tunnel?: string): boolean => { asked.push([origin, tunnel]); return tunnel === carrier }
    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel, direct, directSession: () => SESSION, profileFetch: profile, ...found(), carries: carriesOnly('socks5') })
    expect(await (await ownFetchForTab(ordinary, 'socks5')(FOUND)).text()).toBe('profile socks5')
    await expect(ownFetchForTab(ordinary, 'nym')(FOUND)).rejects.toThrow(refusal)
    await expect(ownFetchForTab(ordinary, 'integration')(FOUND)).rejects.toThrow(refusal)
    expect(asked).toEqual([[undefined, 'socks5'], [undefined, 'nym'], [undefined, 'integration']])
    expect(profile).toHaveBeenCalledTimes(1)
    expect(await (await ownFetchForTab(ordinary, 'nym')('https://suggest.example/?q=a')).text(), 'any other name is as before').toBe('profile nym')
  })

  it('is refused for a tab with a tunnel choice while the domain is switched off, or when nothing says which tunnel carries it', async () => {
    const profile = vi.fn(() => async () => new Response('profile'))
    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel, direct, directSession: () => SESSION, profileFetch: profile, ...found('off'), carries: carries(true) })
    await expect(ownFetchForTab(ordinary, 'socks5')(FOUND)).rejects.toThrow(refusal)
    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel, direct, directSession: () => SESSION, profileFetch: profile, ...found() })
    await expect(ownFetchForTab(ordinary, 'socks5')(FOUND)).rejects.toThrow(refusal)
    expect(profile).not.toHaveBeenCalled()
  })

  it('is refused when nothing says whether a tunnel carries it', async () => {
    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel, direct, directSession: () => SESSION, ...found() })
    await expect(ownFetch(ordinary)(FOUND)).rejects.toThrow(refusal)
    expect(tunnel).not.toHaveBeenCalled()
  })

  it('is refused before routes run, by the browser\'s own record', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'own-requests-found-'))
    writeFileSync(join(dir, 'found-domains.json'), JSON.stringify({ version: 1, found: [record('on')] }))
    await foundDomainsSubsystem.afterReady?.({ app: { getPath: () => dir }, privateSession: false, integrations: undefined } as never)
    try {
      await expect(ownFetch(ordinary)(FOUND)).rejects.toThrow(refusal)
      expect(ordinary).not.toHaveBeenCalled()
    } finally {
      await foundDomainsSubsystem.beforeQuit?.()
    }
  })

  it('leaves every other address as it was', async () => {
    setOwnRequests({ everywhere: () => false, isRouted: () => true, tunnel, direct, directSession: () => SESSION, ...found() })
    for (const url of ['https://shop.tunnelled.example/x', 'https://example.com/shop.tunnelled', 'https://93.184.216.34/', 'not a url']) expect(await (await ownFetch(ordinary)(url)).text(), url).toBe('ordinary')
  })
})

describe('a read of a name the name front carries', () => {
  const signedIn = vi.fn(async () => new Response('signed in'))
  const carries = (url: string): boolean => new URL(url).hostname.endsWith('.eth')

  it('is made with the request that answers the front\'s sign-in, and any other URL with the one it was given', async () => {
    setOwnRequests({ everywhere: () => false, isRouted: () => true, tunnel, direct, directSession: () => SESSION, names: { carries, signedIn } })
    const init = { redirect: 'follow' } as const
    expect(await (await fetchSigningInToNames(ordinary)('https://scores.eth/score/provider.json', init)).text()).toBe('signed in')
    expect(signedIn).toHaveBeenCalledWith('https://scores.eth/score/provider.json', init)
    expect(await (await fetchSigningInToNames(ordinary)('https://api.example/x')).text()).toBe('ordinary')
    expect(ordinary).toHaveBeenCalledTimes(1)
  })

  it('is made as it was before routes run, and where no name is carried', async () => {
    expect(await (await fetchSigningInToNames(ordinary)('https://scores.eth/x')).text()).toBe('ordinary')
    world(false)
    expect(await (await fetchSigningInToNames(ordinary)('https://scores.eth/x')).text()).toBe('ordinary')
    expect(signedIn).not.toHaveBeenCalled()
  })
})
