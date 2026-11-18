import { afterEach, describe, expect, it, vi } from 'vitest'
import { installRelayCallers } from '../../../main/route/name-relay/pinned-endpoint.js'
import { INTEGRATION_HOST_NOT_LOOKED_UP } from '../../../protocols/integration-path-host.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { setOwnRequests } from '../../../main/route/own-requests.js'

const resolveHost = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ net: { resolveHost } }))
vi.mock('../../../main/route/found-names.js', async (original) => ({ ...await original<typeof import('../../../main/route/found-names.js')>(), isFoundName: (host: string) => host.endsWith('.tunnelled') }))

const { electronResolveHost } = await import('../resolve.js')

afterEach(() => { setOwnRequests(undefined); installRelayCallers(undefined); resolveHost.mockReset() })

describe('electronResolveHost.atFarEnd', () => {
  const world = (everywhere: boolean): void => {
    setOwnRequests({
      everywhere: () => everywhere,
      isRouted: () => true,
      tunnel: async () => new Response(''),
      direct: async () => new Response(''),
      directSession: () => ({}),
      siteTunnelled: (origin) => origin === 'https://picked.example'
    })
  }

  it('names a website with a tunnel of its own as resolved at the far end, whatever the browser-wide setting says', () => {
    world(false)
    expect(electronResolveHost.atFarEnd?.('https://picked.example')).toBe(true)
    expect(electronResolveHost.atFarEnd?.('https://plain.example')).toBe(false)
    world(true)
    expect(electronResolveHost.atFarEnd?.('https://picked.example')).toBe(true)
  })

  it('names nothing as resolved at the far end before routes run', () => {
    expect(electronResolveHost.atFarEnd?.('https://picked.example')).toBe(false)
  })
})

describe('electronResolveHost for a name on the integration path', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('rejects before Chromium\'s resolver and the relay\'s lookup are asked, whichever of them would have answered', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const lookup = vi.fn(async () => ['93.184.216.34'])
    resolveHost.mockResolvedValue({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] })
    await expect(electronResolveHost('shop.orv')).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
    installRelayCallers({ lookup, systemAnswer: async () => 'PROXY 127.0.0.1:3128' })
    await expect(electronResolveHost('Shop.ORV.')).rejects.toThrow(INTEGRATION_HOST_NOT_LOOKED_UP)
    expect(lookup).not.toHaveBeenCalled()
    expect(resolveHost).not.toHaveBeenCalled()
  })
})

describe('electronResolveHost for a name under a found domain', () => {
  it('rejects before Chromium\'s resolver and the relay\'s lookup are asked, which the name\'s carrier alone may do', async () => {
    resolveHost.mockResolvedValue({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] })
    const lookup = vi.fn(async () => ['93.184.216.34'])
    await expect(electronResolveHost('shop.tunnelled')).rejects.toThrow(/found for your proxy/)
    installRelayCallers({ lookup, systemAnswer: async () => 'PROXY 127.0.0.1:3128' })
    await expect(electronResolveHost('cdn.shop.tunnelled')).rejects.toThrow(/found for your proxy/)
    expect(lookup).not.toHaveBeenCalled()
    expect(resolveHost).not.toHaveBeenCalled()
  })
})

describe('electronResolveHost', () => {
  it('asks Chromium\'s resolver for a name while the name relay is not running', async () => {
    resolveHost.mockResolvedValue({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] })
    expect(await electronResolveHost('cdn.example')).toEqual(['93.184.216.34'])
    expect(resolveHost).toHaveBeenCalledExactlyOnceWith('cdn.example')
  })

  it('asks the relay\'s lookup, and never this computer\'s resolver, while the name relay runs', async () => {
    const lookup = vi.fn(async () => ['93.184.216.34', '2606:2800:220:1::1'])
    installRelayCallers({ lookup, systemAnswer: async () => 'PROXY 127.0.0.1:3128' })
    resolveHost.mockResolvedValue({ endpoints: [{ address: '10.0.0.5', family: 'ipv4' }] })
    expect(await electronResolveHost('cdn.example')).toEqual(['93.184.216.34', '2606:2800:220:1::1'])
    expect(lookup).toHaveBeenCalledExactlyOnceWith('cdn.example', 'https://cdn.example/')
    expect(resolveHost).not.toHaveBeenCalled()
  })

  it('fails the way the relay\'s lookup does, with no fallback to this computer\'s resolver', async () => {
    installRelayCallers({ lookup: async () => { throw new Error('not-found') }, systemAnswer: async () => 'PROXY 127.0.0.1:3128' })
    resolveHost.mockResolvedValue({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] })
    await expect(electronResolveHost('nowhere.example')).rejects.toThrow('not-found')
    expect(resolveHost).not.toHaveBeenCalled()
  })
})
