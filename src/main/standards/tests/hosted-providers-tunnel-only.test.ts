// A network node that declares `tunnelOnly` answers only a call that serves a tunnel, and by its instance on that tunnel: a call that serves no tunnel is refused before its host is asked or started, so the
// router's walk goes on to the next node and what the node reads is never read for a website off a tunnel. A node that declares nothing of the kind is asked off a tunnel as before.
import { afterEach, describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { ORIGIN, nodeDeclaration } from '../../integrations/tests/support.js'
import type { TunnelKind } from '../../route/route-state.js'
import { setTabTunnelSource } from '../../route/tab-tunnel.js'
import { withNet, READ, setup } from './hosted-fakes.js'
import type { Routes } from './hosted-fakes.js'

const SHOP = 'https://shop.example'
const never = new AbortController().signal

afterEach(() => { setTabTunnelSource(undefined) })

/** The router's walk over the one hosted node, with its host ready: whether the host was asked, the route of the host the walk started, and what the page is told. */
async function walk (routes: Routes, who: { readonly caller: string, readonly onBehalfOf?: string, readonly sender?: number, readonly tunnel?: TunnelKind }, tunnelOnly: boolean, refuseRoutes = false, next?: { readonly asked: number[] }) {
  const declaration: Integration = { ...withNet(nodeDeclaration('mine', [READ])), ...(tunnelOnly ? { tunnelOnly: true as const } : {}) } as Integration
  const made = setup({ routes, mine: { declaration, key: READ }, ...(refuseRoutes ? { refuseRoutes: true as const } : {}) })
  const entry = made.row('mine')
  const provider = entry === undefined ? undefined : made.hosted.providerFor(entry)
  if (provider === undefined) throw new Error('no provider')
  made.standards.providers.add(provider)
  // A provider the person's order puts after the node, held to no tunnel: it answers a call that serves none.
  if (next !== undefined) made.standards.providers.add({ id: 'internal:next', name: 'Next', where: 'this computer', codes: ['ETH_NET_0_1'], call: async () => { next.asked.push(1); return 1 } })
  made.observers[0]?.(provider.id, made.doc.adapter)
  made.doc.deliver({ type: 'ready', provides: [READ] })
  const done = who.onBehalfOf === undefined
    ? made.standards.router.forBroker.call({ caller: who.caller, depth: 1, deadlineAt: Date.now() + 5_000, code: 'ETH_NET_0_1', fn: 'chainId', args: [] }, never)
    : made.standards.router.callInternal(who.caller, 'ETH_NET_0_1', 'chainId', [], { onBehalfOf: who.onBehalfOf, ...(who.sender === undefined ? {} : { sender: who.sender }), ...(who.tunnel === undefined ? {} : { tunnel: who.tunnel }) })
  let words = ''
  const outcome = done.then(() => 'answered', (error: { code?: string, message?: string }) => { words = error.message ?? ''; return error.code ?? 'failed' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  const sent = made.doc.sent.filter((message) => (message as { type?: string }).type === 'call')
  if (sent.length > 0) made.doc.deliver({ type: 'reply', id: (sent[0] as { id: number }).id, ok: true, value: 1 })
  return { reached: sent.length > 0, outcome: await outcome, words, route: made.startedRoutes.at(-1), routes: made.startedRoutes, started: made.started.length, log: made.log.join('\n') }
}

describe('a node that answers only a call that serves a tunnel', () => {
  it('is refused a call that serves no tunnel before its host is asked or started, so no site off a tunnel reads what it reads', async () => {
    const own = await walk({}, { caller: SHOP }, true)
    expect(own).toMatchObject({ reached: false, outcome: 'unavailable', started: 0 })
    expect(own.log).toContain('answers only a call in a tunnel')
    // The page is told what it is told of any call no provider can answer: the words never say that a tunnel exists, or that the node would answer in one.
    expect(own.words).toBe('no provider can answer this call now')
    expect(await walk({}, { caller: 'internal:verifier', onBehalfOf: SHOP }, true)).toMatchObject({ reached: false, outcome: 'unavailable', started: 0 })
    expect(await walk({ kinds: { [ORIGIN]: 'nym' } }, { caller: SHOP }, true), 'a node whose host leaves by a tunnel is still asked only for a call that serves one').toMatchObject({ reached: false, outcome: 'unavailable', started: 0 })
  })

  it('leaves what another site or tab gets to the person\'s order: a call that serves no tunnel goes on to the next provider, and one that serves a tunnel is answered by the node as any node would', async () => {
    const off = { asked: [] as number[] }
    expect(await walk({}, { caller: SHOP }, true, false, off)).toMatchObject({ reached: false, outcome: 'answered', started: 0 })
    expect(off.asked, 'the next provider answered it').toHaveLength(1)
    const on = { asked: [] as number[] }
    expect(await walk({ profiles: { [SHOP]: 'nym' } }, { caller: SHOP }, true, false, on)).toMatchObject({ reached: true, outcome: 'answered', route: 'nym' })
    expect(on.asked, 'the node answered first, as its place in the order says').toEqual([])
    const plain = { asked: [] as number[] }
    expect(await walk({}, { caller: SHOP }, false, false, plain), 'a node that declares nothing is asked first off a tunnel').toMatchObject({ reached: true, outcome: 'answered' })
    expect(plain.asked).toEqual([])
  })

  it('is asked, as any node is, off a tunnel when it does not declare it', async () => {
    expect(await walk({}, { caller: SHOP }, false)).toMatchObject({ reached: true, outcome: 'answered', route: undefined })
  })

  it('is answered by its instance on the tunnel of a website that has one of its own, never by its own host', async () => {
    expect(await walk({ profiles: { [SHOP]: 'nym' } }, { caller: SHOP }, true)).toMatchObject({ reached: true, outcome: 'answered', route: 'nym' })
    expect(await walk({ profiles: { [SHOP]: 'socks5' } }, { caller: SHOP }, true)).toMatchObject({ reached: true, outcome: 'answered', route: 'socks5' })
  })

  it('is answered by its instance on the tunnel of a tab the person set to one, and refused a tab with no choice', async () => {
    setTabTunnelSource({ choiceOfContents: () => undefined, choiceOfPage: (id) => id === 7 ? 'nym' : undefined, isInTab: () => true, kindShowing: () => undefined, choiceShowing: () => undefined })
    expect(await walk({}, { caller: 'internal:verifier', onBehalfOf: SHOP, sender: 7 }, true)).toMatchObject({ reached: true, outcome: 'answered', route: 'nym' })
    expect(await walk({}, { caller: 'internal:verifier', onBehalfOf: SHOP, sender: 8 }, true)).toMatchObject({ reached: false, outcome: 'unavailable', started: 0 })
  })

  it('is refused, and never answered by its own host, when the tunnel of the tab cannot start an instance of it (a tunnel with no address to carry it)', async () => {
    setTabTunnelSource({ choiceOfContents: () => undefined, choiceOfPage: () => 'nym', isInTab: () => true, kindShowing: () => undefined, choiceShowing: () => undefined })
    const refused = await walk({}, { caller: 'internal:verifier', onBehalfOf: SHOP, sender: 7 }, true, true)
    expect(refused).toMatchObject({ reached: false, outcome: 'unavailable' })
    expect(refused.routes.length, 'the tunnel was asked for an instance').toBeGreaterThan(0)
    expect(refused.routes.every((route) => route === 'nym'), 'no host was started off the tunnel in its place').toBe(true)
    expect((await walk({ profiles: { [SHOP]: 'socks5' } }, { caller: SHOP }, true, true)).routes.every((route) => route === 'socks5')).toBe(true)
  })

  it('is asked of no host when the call serves two tunnels, or an app the person routed: no tunnel carries what it reads for them', async () => {
    expect(await walk({ profiles: { [SHOP]: 'nym' } }, { caller: 'internal:verifier', onBehalfOf: SHOP, tunnel: 'socks5' }, true)).toMatchObject({ reached: false, outcome: 'unavailable', started: 0 })
    expect(await walk({ apps: [SHOP], kinds: { [SHOP]: 'nym' } }, { caller: SHOP }, true)).toMatchObject({ reached: false, outcome: 'unavailable', started: 0 })
  })
})
