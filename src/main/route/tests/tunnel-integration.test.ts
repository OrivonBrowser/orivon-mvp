// The opener over a tunnel: an address the chain gave is dialled through the tunnel by address, a name of the engine is handed to it
// as a name, and nothing is looked up here.

import { Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RouteProvider } from '../../../broker/route/provider.js'
import { SOCKS5_REPLY } from '../../../broker/route/socks5.js'
import type { NameOutcome } from '../../../protocols/name-outcome.js'
import { NameRouter } from '../../../protocols/name-router.js'
import { FrontRefusal } from '../front.js'
import type { FrontTarget } from '../front.js'
import { createFrontCounts } from '../integration-counts.js'
import { ASK_MARGIN_MS, CHROMIUM_CONNECT_WAIT_MS } from '../integration-opener.js'
import type { TunnelKind } from '../route-state.js'
import { createTunnelIntegration, TUNNEL_NOT_AVAILABLE } from '../tunnel-integration.js'

const PUBLIC = '93.184.216.34'

function rig (outcome: NameOutcome, provider: () => RouteProvider | undefined, tunnel: TunnelKind | undefined = undefined) {
  const router = new NameRouter()
  router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
  const counts = createFrontCounts('tunnel')
  const askedOn: Array<TunnelKind | undefined> = []
  const open = createTunnelIntegration({ router, askOutcome: async (_host, route) => { askedOn.push(route); return outcome }, verifierPort: () => undefined }, counts)(provider, tunnel)
  return { open, counts, router, askedOn }
}

const target = (host: string, port = 443, signal = new AbortController().signal): FrontTarget => ({ host, port, url: `https://${host}/`, signal })

function recording (calls: string[]): RouteProvider {
  return { connect: async (host, port) => { calls.push(`${host}:${String(port)}`); return new Socket() } }
}

describe('a host on the integration path through a tunnel', () => {
  it('dials an address the chain gave through the tunnel by address, and nothing else', async () => {
    const calls: string[] = []
    const { open, router, counts } = rig({ kind: 'address', addresses: [PUBLIC] }, () => recording(calls))
    await open(target('shop.orv'))
    expect(calls).toEqual([`${PUBLIC}:443`])
    expect(router.decisionOf('shop.orv', undefined)).toBe('address')
    expect(counts.reading()).toMatchObject({ address: 1 })
  })

  it('hands a name of the engine to the tunnel as a name, on port 80 as on 443', async () => {
    const calls: string[] = []
    const { open, router, counts } = rig({ kind: 'engine' }, () => recording(calls))
    await open(target('Shop.ORV', 80))
    expect(calls).toEqual(['shop.orv:80'])
    expect(router.decisionOf('shop.orv', undefined)).toBe('engine')
    expect(counts.reading()).toMatchObject({ engine: 1 })
  })

  it('hands a name the tunnel\'s far side says has no address to the verifier, which words it, and records nothing on the tunnel', async () => {
    const provider: RouteProvider = { connect: async () => { throw new Error('Socks5 proxy rejected connection - HostUnreachable') } }
    const { open, counts, router } = rig({ kind: 'engine' }, () => provider)
    await expect(open(target('nobody.orv'))).rejects.toMatchObject({ status: 403 })
    expect(counts.reading()).toMatchObject({ lastRefusal: 'no-listener' })
    expect(router.decisionOf('nobody.orv', undefined)).toBeUndefined()
  })

  it.each(Object.keys(SOCKS5_REPLY).filter((name) => name !== 'HostUnreachable'))('answers a tunnel whose far side replied %s as a failure to reach the name, never as a name nobody has, and records nothing', async (reply) => {
    const provider: RouteProvider = { connect: async () => { throw new Error(`Socks5 proxy rejected connection - ${reply}`) } }
    const { open, counts, router } = rig({ kind: 'engine' }, () => provider)
    await expect(open(target('shop.orv'))).rejects.toMatchObject({ status: 502 })
    expect(counts.reading()).toMatchObject({ lastRefusal: 'dial-failed', content: 0, engine: 0 })
    expect(router.decisionOf('shop.orv', undefined)).toBeUndefined()
  })

  it('answers a reply the package has no name for as a failure to reach the name', async () => {
    const provider: RouteProvider = { connect: async () => { throw new Error('Socks5 proxy rejected connection - undefined') } }
    const { open, counts, router } = rig({ kind: 'engine' }, () => provider)
    await expect(open(target('shop.orv'))).rejects.toMatchObject({ status: 502 })
    expect(counts.reading()).toMatchObject({ lastRefusal: 'dial-failed', content: 0 })
    expect(router.decisionOf('shop.orv', undefined)).toBeUndefined()
  })

  it('answers a tunnel that could not be reached as a failure of the tunnel, not as a name nobody has', async () => {
    const provider: RouteProvider = { connect: async () => { throw new Error('the proxy did not answer') } }
    const { open, counts } = rig({ kind: 'engine' }, () => provider)
    await expect(open(target('nobody.orv'))).rejects.toMatchObject({ status: 502 })
    expect(counts.reading()).toMatchObject({ lastRefusal: 'dial-failed' })
  })

  it('reads the tunnel at each connection, so a tunnel that moved applies to the next', async () => {
    const first: string[] = []
    const second: string[] = []
    let current = recording(first)
    const { open } = rig({ kind: 'engine' }, () => current)
    await open(target('shop.orv'))
    current = recording(second)
    await open(target('shop.orv'))
    expect({ first, second }).toEqual({ first: ['shop.orv:443'], second: ['shop.orv:443'] })
  })

  it('refuses 503 in words, and dials nothing, while the front has no tunnel', async () => {
    const { open, counts } = rig({ kind: 'engine' }, () => undefined)
    const error = await open(target('shop.orv')).then(() => undefined, (caught: unknown) => caught)
    expect(error).toBeInstanceOf(FrontRefusal)
    expect(error).toMatchObject({ status: 503, reason: TUNNEL_NOT_AVAILABLE })
    expect(counts.reading()).toMatchObject({ engine: 0, refused: 1, lastRefusal: 'dial-failed' })
  })

  it('never reaches the tunnel for a name that is not on the integration path', async () => {
    const calls: string[] = []
    const { open } = rig({ kind: 'engine' }, () => recording(calls))
    await expect(open(target('plain.example'))).rejects.toBeInstanceOf(FrontRefusal)
    expect(calls).toEqual([])
  })

  it('never reaches the tunnel for content or a stop: the verifier serves those', async () => {
    const calls: string[] = []
    for (const outcome of [{ kind: 'content' }, { kind: 'stop', reason: 'not-found' }] as const) {
      const { open } = rig(outcome, () => recording(calls))
      await open(target('shop.orv')).catch(() => undefined)
    }
    expect(calls).toEqual([])
  })
})

describe('the route a tunnel front asks the chain on', () => {
  it.each<TunnelKind | undefined>(['nym', 'socks5', 'integration', undefined])('is the tunnel the front was made for, and the decision is recorded under it: %s', async (tunnel) => {
    const { open, askedOn, router } = rig({ kind: 'address', addresses: [PUBLIC] }, () => recording([]), tunnel)
    await open(target('shop.orv'))
    expect(askedOn).toEqual([tunnel])
    expect(router.decisionOf('shop.orv', tunnel)).toBe('address')
    for (const other of ['nym', 'socks5', 'integration', undefined] as const) if (other !== tunnel) expect(router.decisionOf('shop.orv', other)).toBeUndefined()
  })
})

describe('how long a tunnel front asks the chain', () => {
  afterEach(() => { vi.useRealTimers() })

  it('answers before Chromium gives up on its CONNECT, though a tunnel is patient for far longer', async () => {
    vi.useFakeTimers()
    const router = new NameRouter()
    router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const counts = createFrontCounts('tunnel')
    const open = createTunnelIntegration({ router, askOutcome: async () => await new Promise<NameOutcome>(() => {}), verifierPort: () => undefined }, counts)(() => recording([]), 'nym')
    const attempt = open(target('shop.orv')).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(CHROMIUM_CONNECT_WAIT_MS - ASK_MARGIN_MS + 1)
    expect(await attempt).toMatchObject({ status: 504 })
    expect(counts.reading().lastRefusal).toBe('outcome-timeout')
  })
})

