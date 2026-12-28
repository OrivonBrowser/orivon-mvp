// What the hosted providers' tests share: the host a document stands for, the route hub's answers, and `setup`, which builds the hosted providers over a registry of integrations and a pool that forks them.
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { ORIGIN, builtIn, installed, nodeDeclaration, profile } from '../../integrations/tests/support.js'
import type { AcquireResult, HostSpec } from '../../integration-host/host-pool.js'
import type { HostProcessAdapter } from '../../integration-host/host-process.js'
import type { SubsystemContext } from '../../registry.js'
import { createHostedProviders } from '../hosted-providers.js'
import type { TunnelKind } from '../../route/route-state.js'
import { createStandardsService } from '../standards-service.js'

/** A node that declares a socket kind, so it opens connections of its own and its answers are checked against the website's tunnel. */
export const withNet = (declaration: Integration): Integration => ({ ...declaration, capabilities: { net: { https: { connect: ['node.example:443'] } } } })
/** A node that also declares a port to listen on: it holds a port of its own, so it has one route. */
export const withListen = (declaration: Integration): Integration => ({ ...declaration, capabilities: { net: { ...declaration.capabilities?.net, tcp: { listen: { local: ['4001'] } } } } })
/** A node that also connects to a program on this computer: its declaration reaches a node, whatever its rows say they read. */
export const withLocal = (declaration: Integration): Integration => ({ ...declaration, capabilities: { net: { ...declaration.capabilities?.net, tcp: { connect: ['localhost:5001'] } } } })

/** A node that also runs a program on this computer: it has one route, and answers no call in a tunnel. */
export const withProgram = (declaration: Integration): Integration => ({ ...declaration, capabilities: { ...declaration.capabilities, native: { programs: [{ name: 'fixture', title: 'Fixture', file: 'fixture', commands: { run: [] } }] } } })

export const READ = 'ETH_NET_0_1_READONLY'
export const PRINCIPAL = integrationPrincipal(ORIGIN, 'mine') ?? ''
export const OTHER = integrationPrincipal(ORIGIN, 'other') ?? ''

export interface Document {
  readonly adapter: HostProcessAdapter
  readonly sent: unknown[]
  deliver: (message: unknown) => void
  exit: () => void
}

/** What the pool forks: the few members of an adapter that the channel's hub uses, with a port it can be told apart by. */
export function document (): Document {
  const listeners: { message: Array<(message: unknown) => void>, exit: Array<(code: number) => void> } = { message: [], exit: [] }
  const sent: unknown[] = []
  const adapter = {
    port: { name: 'main end' },
    exited: false,
    pid: 4242,
    opened: Promise.resolve({ ok: true }),
    on: (event: 'message' | 'exit', listener: never) => { (listeners[event] as unknown[]).push(listener) },
    postMessage: (message: unknown) => { sent.push(message) },
    kill: () => {}
  } as unknown as HostProcessAdapter
  return { adapter, sent, deliver: (message) => { listeners.message.forEach((listener) => { listener(message) }) }, exit: () => { listeners.exit.forEach((listener) => { listener(0) }) } }
}

/** What the route hub answers for an origin: the apps routed, the profile a website runs in, and the tunnel each origin's traffic goes through. */
export interface Routes {
  readonly apps?: readonly string[]
  readonly profiles?: Readonly<Record<string, string>>
  readonly kinds?: Readonly<Record<string, string>>
  /** The tunnel each integration's own host leaves by on the person's setting alone, where a proxy of the system moves it: what `kinds` says when left out. */
  readonly bySetting?: Readonly<Record<string, string>>
}

/** The host a principal is started as, when a test has a document for each: its own host, or its instance on `route`. */
export interface HostDocument { readonly principal: Principal, readonly adapter: HostProcessAdapter, readonly route?: TunnelKind }

/** What `setup` may be told beyond the defaults. */
export interface SetupOptions {
  readonly ownerOfPort?: Principal | undefined
  readonly routes?: Routes
  readonly listens?: boolean
  readonly local?: boolean
  readonly authorized?: true
  readonly hosts?: readonly HostDocument[]
  /** The pool refuses to start an instance on a route (a tunnel with no address to carry it): the host of the declaration itself is started as ever. */
  readonly refuseRoutes?: true
  /** The node `mine` also runs a program. */
  readonly program?: true
  readonly privateSession?: boolean
  readonly spacesFile?: string
  readonly replaceSalt?: () => void
  /** The declaration of the integration `mine` and the code it is kept under, in place of the node's. */
  readonly mine?: { readonly declaration: Integration, readonly key: string }
  /** Takes the arguments of every call the host asks the broker to authorize, in order. */
  readonly authorizedArgs?: unknown[][]
}

export function setup (options: SetupOptions = {}) {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([builtIn('helios', 'network-node', READ, { provides: [READ] })])
  const node = withNet(nodeDeclaration('mine', [READ]))
  service.install(options.mine !== undefined ? installed(options.mine.declaration, options.mine.key) : installed(options.listens === true ? withListen(node) : options.local === true ? withLocal(node) : options.program === true ? withProgram(node) : node, READ))
  const standards = createStandardsService({ now: Date.now })
  const doc = document()
  // The fork hook always tells the kind of the host it forked; a test that does not name one forks an installed host.
  const observers: Array<(principal: Principal, adapter: HostProcessAdapter, route?: TunnelKind, kind?: HostSpec['kind']) => unknown> = []
  const started: Principal[] = []
  const startedRoutes: Array<'nym' | 'socks5' | 'integration' | undefined> = []
  let routeStarted: 'nym' | 'socks5' | 'integration' | undefined
  const lacks: Array<{ principal: Principal, code: string, missing: readonly string[] }> = []
  const log: string[] = []
  const levels: string[] = []
  const ctx = {
    integrations: service,
    privateSession: options.privateSession === true,
    broker: { use: { handleForPrincipal: () => null, authorizePrincipal: (caller: Principal, code: string, fn: string, args: readonly unknown[]) => { if (options.authorized !== true) throw new Error('not reached'); options.authorizedArgs?.push([...args]); return { caller, code, fn, deadlineAt: Infinity, stillGranted: () => true, signal: new AbortController().signal, release: () => {} } }, checkResult: () => true, standardOff: () => false, requireStandardOn: () => {} } },
    ...(options.routes === undefined ? {} : {
      routes: {
        hub: {
          isApp: (origin: string) => options.routes?.apps?.includes(origin) === true,
          isRouted: (origin: string) => options.routes?.apps?.includes(origin) === true || options.routes?.kinds?.[origin] !== undefined,
          profileFor: (origin: string) => options.routes?.profiles?.[origin],
          kindOf: (origin: string) => options.routes?.kinds?.[origin],
          // An integration's own host leaves where its offering origin does; the test's integrations are all offered from `ORIGIN`.
          hostKindOf: (principal: string) => options.routes?.kinds?.[principal.slice('integration:'.length, principal.indexOf('#'))],
          hostKindBySetting: (principal: string) => (options.routes?.bySetting ?? options.routes?.kinds)?.[principal.slice('integration:'.length, principal.indexOf('#'))]
        }
      }
    }),
    integrationHost: {
      onFork: (observer: (principal: Principal, adapter: HostProcessAdapter, route: TunnelKind | undefined, kind: HostSpec['kind']) => unknown) => { observers.push((principal, adapter, route, kind = 'installed') => observer(principal, adapter, route, kind)) },
      functionsFrom: () => {},
      lifetime: {
        noteLack: (principal: Principal, code: string, missing: readonly string[]) => { lacks.push({ principal, code, missing }) },
        backgroundEnded: () => {},
        strike: (principal: Principal, _kind: string, reason: string) => { log.push(`[integration-host] ${principal}: ${reason}`) }
      },
      start: async (principal: Principal, route?: 'nym' | 'socks5' | 'integration'): Promise<AcquireResult> => { started.push(principal); startedRoutes.push(route); routeStarted = route; if (options.refuseRoutes === true && route !== undefined) return { ok: false, reason: 'failed' }; return { ok: true, adapter: options.hosts?.find((host) => host.principal === principal && host.route === route)?.adapter ?? doc.adapter } },
      principalOfPort: (port: unknown) => options.hosts?.find((host) => host.adapter.port === port)?.principal ?? ('ownerOfPort' in options ? options.ownerOfPort : PRINCIPAL),
      routeOfPort: (port: unknown) => { const held = options.hosts?.find((host) => host.adapter.port === port); return held === undefined ? routeStarted : held.route }
    }
  } as unknown as SubsystemContext
  const hosted = createHostedProviders(ctx, standards, (message, level) => { log.push(message); levels.push(level ?? 'warn') }, undefined, options.spacesFile, options.replaceSalt)
  const row = (id: string) => service.entries().find((entry) => entry.id === `${ORIGIN}#${id}`)
  return { hosted, standards, doc, observers, started, startedRoutes, lacks, log, levels, row, service }
}
