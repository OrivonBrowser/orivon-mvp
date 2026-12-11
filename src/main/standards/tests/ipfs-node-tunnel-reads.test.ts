// What the package's IPFS node page may answer for a website on a tunnel: a code read (`IPFS_0_2.get`) travels the ordinary hosted-provider path, and the person's setting for
// nodes decides whether that website may use the node at all. With the nodes direct, the node would show this computer's address and the blocks the website asks for, which the
// tunnel hides, so the call is refused before the host is asked or started; with the nodes on that tunnel's route it is answered by the node's own host.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { IPFS_NODE_DECLARATION, IPFS_NODE_DECLARATION_ID } from '../../../packages/ipfs/node/declaration.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { installed, profile } from '../../integrations/tests/support.js'
import type { AcquireResult, HostSpec } from '../../integration-host/host-pool.js'
import type { HostProcessAdapter } from '../../integration-host/host-process.js'
import type { SubsystemContext } from '../../registry.js'
import { createRouteHub } from '../../route/route-hub.js'
import type { RouteHub } from '../../route/route-hub.js'
import { RouteStore } from '../../route/route-store.js'
import { setOwnRequests } from '../../route/own-requests.js'
import type { OwnRequests } from '../../route/own-requests.js'
import type { TunnelKind } from '../../route/route-state.js'
import { configureNodeRoute } from '../../verifier/node-route.js'
import { createHostedProviders } from '../hosted-providers.js'
import { createStandardsService } from '../standards-service.js'

const NODE_ORIGIN = 'https://ipfs.orivon.eth'
const NODE = integrationPrincipal(NODE_ORIGIN, IPFS_NODE_DECLARATION_ID) ?? ''
const SHOP = 'https://shop.example'
const OPEN = 'https://open.example'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const never = new AbortController().signal

const hubs: RouteHub[] = []
afterEach(async () => {
  for (const hub of hubs.splice(0)) await hub.dispose()
  setOwnRequests(undefined)
  configureNodeRoute({ followTunnel: () => false })
})

interface Settings {
  /** Whether the whole browser is on a tunnel. */
  readonly everywhere: boolean
  /** Whether the person asked the nodes to follow the tunnel (`network.tunnel.nodes`). */
  readonly nodesFollow: boolean
}

/** The router's walk over the node page's provider, with the real route hub deciding where the node's host leaves: what the page is told, and whether the host was asked or started. */
async function read (settings: Settings, caller: string, onBehalfOf?: string, asked: { readonly fn: string, readonly args: unknown[] } = { fn: 'get', args: [CID] }) {
  // Whether the nodes serve a tunnel's website is one rule (`nodesMayServeTunnelSites`): they run through the tunnel the whole browser is on when the person asked them to follow it.
  setOwnRequests({ everywhere: () => settings.everywhere, isRouted: () => true, tunnel: async () => new Response(), direct: async () => new Response(), directSession: () => ({}) } satisfies OwnRequests)
  configureNodeRoute({ followTunnel: () => settings.nodesFollow, nodesTunnel: () => 'nym' })
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  expect(service.install(installed(IPFS_NODE_DECLARATION, 'IPFS_0_2', NODE_ORIGIN)).ok).toBe(true)
  const standards = createStandardsService({ now: Date.now })
  const store = new RouteStore(null)
  store.setEntry(SHOP, 'nym')
  const hub = createRouteHub({
    store,
    targetOf: () => ({ host: 'nym.invalid', port: 0 }),
    defaultKind: () => 'nym',
    providerFor: () => ({ connect: async () => { throw new Error('no connection in this test') } }),
    isApp: () => false,
    everywhere: () => settings.everywhere,
    nodeHost: (principal) => principal === NODE,
    nodesFollow: () => settings.nodesFollow
  })
  hubs.push(hub)
  const sent: unknown[] = []
  const started: Array<TunnelKind | undefined> = []
  const observers: Array<(principal: Principal, adapter: HostProcessAdapter, route: TunnelKind | undefined, kind: HostSpec['kind']) => unknown> = []
  const messages: Array<(message: unknown) => void> = []
  const adapter = {
    port: { name: 'main end' },
    exited: false,
    pid: 4242,
    opened: Promise.resolve({ ok: true }),
    on: (event: 'message' | 'exit', listener: never) => { if (event === 'message') messages.push(listener) },
    postMessage: (message: unknown) => { sent.push(message) },
    kill: () => {}
  } as unknown as HostProcessAdapter
  const ctx = {
    integrations: service,
    broker: { use: { handleForPrincipal: () => null, authorizePrincipal: () => { throw new Error('not reached') }, checkResult: () => true, standardOff: () => false, requireStandardOn: () => {} } },
    routes: { hub },
    integrationHost: {
      onFork: (observer: (principal: Principal, adapter: HostProcessAdapter, route: TunnelKind | undefined, kind: HostSpec['kind']) => unknown) => { observers.push(observer) },
      functionsFrom: () => {},
      lifetime: { noteLack: () => {}, backgroundEnded: () => {}, strike: () => {} },
      start: async (_principal: Principal, route?: TunnelKind): Promise<AcquireResult> => { started.push(route); return { ok: true, adapter } },
      principalOfPort: () => NODE,
      routeOfPort: () => undefined
    }
  } as unknown as SubsystemContext
  const hosted = createHostedProviders(ctx, standards, () => {})
  const entry = service.entries().find((each) => each.principal === NODE)
  const provider = entry === undefined ? undefined : hosted.providerFor(entry)
  if (provider === undefined) throw new Error('no provider for the node page')
  standards.providers.add(provider)
  observers[0]?.(NODE, adapter, undefined, 'installed')
  for (const listener of messages) listener({ type: 'ready', provides: ['IPFS_0_1', 'IPFS_0_2'] })
  const walk = onBehalfOf === undefined
    ? standards.router.forBroker.call({ caller, depth: 1, deadlineAt: Date.now() + 5_000, code: 'IPFS_0_2', fn: asked.fn, args: asked.args }, never)
    : standards.router.callInternal(caller, 'IPFS_0_2', asked.fn, asked.args, { onBehalfOf })
  const outcome = walk.then(() => 'answered', (error: { code?: string }) => error.code ?? 'failed')
  await new Promise((resolve) => setTimeout(resolve, 20))
  const calls = sent.filter((message) => (message as { type?: string }).type === 'call')
  if (calls.length > 0) for (const listener of messages) listener({ type: 'reply', id: (calls[0] as { id: number }).id, ok: true, value: new Uint8Array([1, 2, 3]) })
  return { reached: calls.length > 0, started, outcome: await outcome }
}

describe('a website on a tunnel reads through the node page', () => {
  it('is refused while the nodes run direct, whatever the browser does: the host is neither asked nor started', async () => {
    for (const everywhere of [true, false]) {
      expect(await read({ everywhere, nodesFollow: false }, SHOP), `browser-wide tunnel ${String(everywhere)}`).toEqual({ reached: false, started: [], outcome: 'unavailable' })
    }
  })

  it('is refused when the node would follow a tunnel the whole browser is not on, as for the nodes running direct', async () => {
    expect(await read({ everywhere: false, nodesFollow: true }, SHOP)).toEqual({ reached: false, started: [], outcome: 'unavailable' })
  })

  it('is refused for a call the browser makes for that website as for the website\'s own', async () => {
    expect(await read({ everywhere: true, nodesFollow: false }, 'internal:verifier', SHOP)).toEqual({ reached: false, started: [], outcome: 'unavailable' })
  })

  it('is answered by the node\'s own host while the nodes follow that tunnel', async () => {
    expect(await read({ everywhere: true, nodesFollow: true }, SHOP)).toEqual({ reached: true, started: [undefined], outcome: 'answered' })
    expect(await read({ everywhere: true, nodesFollow: true }, 'internal:verifier', SHOP)).toEqual({ reached: true, started: [undefined], outcome: 'answered' })
  })

  it.each([['add', [new Uint8Array([1])]], ['pin', [CID]], ['unpin', [CID]], ['pins', []], ['importBegin', ['folder', 1]]] as const)('is refused a keep (%s) as a read, while the nodes run direct: the host is neither asked nor started', async (fn, args) => {
    expect(await read({ everywhere: true, nodesFollow: false }, SHOP, undefined, { fn, args: [...args] })).toEqual({ reached: false, started: [], outcome: 'unavailable' })
  })

  it('leaves a website on no tunnel to the node whatever the nodes do', async () => {
    for (const nodesFollow of [true, false]) {
      expect(await read({ everywhere: false, nodesFollow }, OPEN)).toEqual({ reached: true, started: [undefined], outcome: 'answered' })
    }
  })
})
