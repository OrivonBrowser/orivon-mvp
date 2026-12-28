// What `warm-readers.ts` reads of the running browser: the rows the verifier is configured with, the name resolvers, the standards and the
// hosts, each read when something is typed, since all but the address table exist only after the verifier started. No `electron` import.
import { connect } from 'node:net'
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { ADDRESSES } from '../../protocols/address.js'
import { ADDRESS_SUFFIX } from '../../protocols/protocol.js'
import type { LoadRow } from '../../protocols/resolution/load-order.js'
import type { SchemeRowSource } from '../../protocols/verifier-host/scheme-row-source.js'
import type { IntegrationHost } from '../integration-host/integration-host.js'
import type { RouteService } from '../route/route-service.js'
import { allowedTabChoice } from '../route/site-routes.js'
import { tunnelForTab } from '../route/tab-tunnel.js'
import type { StandardsService } from '../standards/standards-service.js'
import { localNodeOfRow } from './local-nodes.js'
import type { NameResolvers } from './name-resolvers.js'
import { createWarmReaders } from './warm-readers.js'
import type { WarmDeps } from './warm-readers.js'

export interface WarmSources {
  readonly protocolRows?: (() => readonly SchemeRowSource[]) | undefined
  readonly providerOf?: ((handle: string, scheme: string, scope: undefined, chosen: () => boolean) => string | undefined) | undefined
  readonly routesOf: () => RouteService | undefined
  readonly resolverOf: NameResolvers['firstFor']
  readonly standards: () => StandardsService | undefined
  readonly host: () => IntegrationHost | undefined
  readonly nameScheme: (name: string) => string | undefined
  readonly loadOrder: () => readonly LoadRow[]
}

/** A node is started by the first connection to its port (`page-node.ts`), so one is made and dropped. Not while its page has yet to take the port (`starting`) or cannot (`failed`): whoever answers there is not the node. */
export function startNode (row: string): void {
  const node = localNodeOfRow(row)
  const state = node?.state().state
  if (node === undefined || state === 'starting' || state === 'failed') return
  const { hostname, port } = new URL(node.endpoint())
  if (port === '0') return
  const socket = connect(Number(port), hostname, () => { socket.destroy() })
  socket.on('error', () => {}) // the load reports what a node that does not answer means
}

/** Never a row the person has Off: nothing here is a choice made for a site. */
const noChoice = (): boolean => false

export function warmDepsOf (sources: WarmSources): WarmDeps {
  const readerOf = (handle: string, scheme: string): string | undefined => sources.providerOf?.(handle, scheme, undefined, noChoice)
  return {
    addresses: ADDRESSES,
    onTunnel: (origin, choice) => {
      const routes = sources.routesOf()
      return routes !== undefined && (routes.everywhere() || tunnelForTab(allowedTabChoice(choice), origin, routes.hub.profileFor(origin)) !== undefined)
    },
    resolver: sources.resolverOf,
    providers: (code) => {
      const module = moduleCodeOf(code)
      return module === undefined ? [] : sources.standards()?.providers.providersFor(module).map((provider) => provider.id) ?? []
    },
    schemeClaimant: (scheme) => {
      const claim = ADDRESSES.integrationHost(`${scheme}.${ADDRESS_SUFFIX}`)?.claim
      return claim === undefined ? undefined : readerOf(claim.by.row, scheme)
    },
    nameScheme: sources.nameScheme,
    loadOrder: sources.loadOrder,
    contentRows: () => (sources.protocolRows?.() ?? []).flatMap((row) => {
      const reader = row.idle === true ? undefined : readerOf(row.handle, row.scheme)
      return reader === undefined ? [] : [{ id: row.row, reader }]
    }),
    failing: (principal) => sources.host()?.lifetime.failing(principal as Parameters<IntegrationHost['start']>[0]) !== undefined,
    start: async (principal) => await sources.host()?.start(principal as Parameters<IntegrationHost['start']>[0]),
    startNode
  }
}

export const createWarmFor = (sources: WarmSources): ReturnType<typeof createWarmReaders> => createWarmReaders(warmDepsOf(sources))
