import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { TabTunnelChoice } from '../../route/tab-tunnel.js'

const { netFetch } = vi.hoisted(() => ({ netFetch: vi.fn(async () => new Response('net')) }))
const { lookup, atFarEnd } = vi.hoisted(() => ({ lookup: vi.fn(async () => ['93.184.216.34']), atFarEnd: vi.fn((_origin: string) => false) }))
vi.mock('electron', () => ({ net: { fetch: netFetch } }))
vi.mock('../../../loader/electron/resolve.js', () => ({ electronResolveSite: Object.assign(lookup, { atFarEnd }) }))

const { mayReachSuggestAddress, suggestFetchFor } = await import('../suggest-net.js')
const { setOwnRequests } = await import('../../route/own-requests.js')

const URL_ASKED = 'https://suggest.example/complete?q=a'
const tunnel = vi.fn(async () => new Response('tunnel'))
const direct = vi.fn(async () => new Response('direct'))
const profileFetch = vi.fn((kind: string) => async () => new Response(`profile ${kind}`))

function routes (everywhere: boolean, withProfile = true): void {
  setOwnRequests({ everywhere: () => everywhere, isRouted: () => true, tunnel, direct, directSession: () => ({}), ...(withProfile ? { profileFetch } : {}) })
}
afterEach(() => { setOwnRequests(undefined); vi.clearAllMocks() })

/** The request the suggestions use. */
const asked = (): Parameters<ReturnType<typeof suggestFetchFor>>[1] => ({ credentials: 'omit', redirect: 'error', referrer: '', signal: new AbortController().signal, headers: {} })

/** Asks as the omnibox does, with the request the suggestions use, and reads what came back. */
async function ask (choice: TabTunnelChoice | undefined, searched?: string): Promise<string> {
  const response = await suggestFetchFor(choice, searched)(URL_ASKED, asked())
  return await new Response(response.body).text()
}

describe('how the address bar asks for suggestions', () => {
  it('through the browser\'s network stack for a tab with no choice, and for a direct one', async () => {
    routes(false)
    for (const choice of [undefined, 'direct'] as const) expect(await ask(choice)).toBe('net')
    expect(profileFetch).not.toHaveBeenCalled()
  })

  it('through the whole-browser tunnel while it is on, for a tab with no choice', async () => {
    routes(true)
    expect(await ask(undefined)).toBe('tunnel')
  })

  it('through the profile session of the tab\'s tunnel, whatever the whole browser is set to', async () => {
    for (const everywhere of [false, true]) {
      routes(everywhere)
      expect(await ask('nym')).toBe('profile nym')
      expect(await ask('socks5')).toBe('profile socks5')
    }
    expect(netFetch).not.toHaveBeenCalled()
    expect(tunnel).not.toHaveBeenCalled()
  })

  it('not at all when the tab\'s tunnel cannot be had, and never directly', async () => {
    routes(false, false)
    await expect(ask('nym')).rejects.toThrow(/tunnel/)
    expect(netFetch).not.toHaveBeenCalled()
  })

  it('only to an address that is public, for a tab with a tunnel choice as for any other', async () => {
    routes(false)
    for (const choice of [undefined, 'direct', 'nym', 'socks5'] as const) {
      for (const address of ['https://192.168.1.1/complete?q=a', 'https://127.0.0.1:8443/complete?q=a', 'https://localhost/complete?q=a']) {
        await expect(suggestFetchFor(choice)(address, asked())).rejects.toThrow(/not public/)
      }
    }
    expect(netFetch).not.toHaveBeenCalled()
    expect(profileFetch).not.toHaveBeenCalled()
  })

  it('looks a name up here to judge it, except where a tunnel resolves it at its far end', async () => {
    routes(false)
    lookup.mockResolvedValueOnce(['10.0.0.8'])
    await expect(suggestFetchFor(undefined)(URL_ASKED, asked())).rejects.toThrow(/not public/)
    expect(lookup).toHaveBeenCalledTimes(1)
    lookup.mockClear()
    expect(await ask('nym')).toBe('profile nym')
    expect(lookup).not.toHaveBeenCalled()
  })

  describe('an engine the person opens only through a tunnel', () => {
    function siteRoutes (tunnelled: string, everywhere = false): void {
      setOwnRequests({ everywhere: () => everywhere, isRouted: () => true, tunnel, direct, directSession: () => ({}), siteTunnelled: (origin) => origin === tunnelled, through: async (origin) => origin === tunnelled ? async () => new Response(`site ${origin}`) : undefined })
    }

    it('is asked in its own tunnel, whatever the whole browser is set to', async () => {
      for (const everywhere of [false, true]) {
        siteRoutes('https://suggest.example', everywhere)
        expect(await ask(undefined)).toBe('site https://suggest.example')
      }
      expect(netFetch).not.toHaveBeenCalled()
    })

    it('is asked in the tunnel of the site searched when suggestions come from another host', async () => {
      siteRoutes('https://search.example')
      expect(await ask(undefined, 'https://search.example')).toBe('site https://search.example')
      expect(netFetch).not.toHaveBeenCalled()
    })

    it('is not looked up here, since the far end of that tunnel resolves the name', async () => {
      siteRoutes('https://search.example')
      atFarEnd.mockImplementation((origin) => origin === 'https://search.example')
      onTestFinished(() => { atFarEnd.mockImplementation(() => false) })
      expect(await ask(undefined, 'https://search.example')).toBe('site https://search.example')
      expect(lookup).not.toHaveBeenCalled()
    })

    it('leaves an engine with no tunnel as it was', async () => {
      siteRoutes('https://other.example')
      expect(await ask(undefined, 'https://search.example')).toBe('net')
    })
  })
})

const resolveTo = (...addresses: string[]) => async (): Promise<string[]> => addresses

describe('the addresses the main process may send typed text to', () => {
  it('are every engine\'s alike: an address is looked up, the browser\'s own engines\' as a site\'s', async () => {
    const never = async (): Promise<string[]> => { throw new Error('no lookup') }
    expect(await mayReachSuggestAddress('https://search.example/ac/?q=x&type=list', never, false, null)).toBe(false)
  })

  it('include a site\'s public address and refuse one that is on this computer or its network', async () => {
    expect(await mayReachSuggestAddress('https://search.example/s?q=x', resolveTo('93.184.216.34'), false, null)).toBe(true)
    expect(await mayReachSuggestAddress('https://search.example/s?q=x', resolveTo('192.168.1.1'), false, null)).toBe(false)
    expect(await mayReachSuggestAddress('https://192.168.1.1/s?q=x', resolveTo('93.184.216.34'), false, null)).toBe(false)
    expect(await mayReachSuggestAddress('https://localhost:8443/?q=x', resolveTo('93.184.216.34'), false, null)).toBe(false)
  })

  it('include the test build\'s own seam', async () => {
    expect(await mayReachSuggestAddress('http://127.0.0.1:9/s?q=x', resolveTo(), false, 'http://127.0.0.1:9/s?q=%s')).toBe(true)
  })
})
