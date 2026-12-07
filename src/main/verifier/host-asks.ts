// What the verifier host asks of main in the middle of a request, other than a reply: the waits on a code it reads inside its own process,
// which the call tracker records as the calls they stand for, the calls to the Ethereum nodes and to the installed name resolvers that only
// main reaches, the calls to the sources that run as pages and to the active row of an address scheme, which main answers through the standards, and the checkpoint Gnosis Chain's
// light client asks for when it starts. Each is forgotten when the host that made it is gone.

import type { CallRow } from '../../contracts/index.js'
import type { EthNodeState, FetchRoute, FromHost, ToHost } from '../../protocols/verifier-host/protocol.js'
import { partitionOnRoute, partitionStoreKey } from '../../protocols/verifier-host/partition-key.js'
import { mirrorSiteOf } from '../route/cookie-mirror/mirror-site.js'
import type { StandardsService } from '../standards/standards-service.js'
import { createCodeCallAnswerer } from './code-call-answerer.js'
import type { CodeCall } from './code-call-answerer.js'
import { createCodeWaits } from './code-waits.js'
import type { CodeWait } from './code-waits.js'
import { createEthereumNodes } from './ethereum-nodes.js'
import type { EthereumNodes } from './ethereum-nodes.js'
import { createGatherAnswerer } from './gather-answerer.js'
import type { GatherSourceFacts } from './gather-answerer.js'
import { nameResolversMoved } from './name-outcome-asker.js'
import { createNameResolvers } from './name-resolvers.js'
import { isListedOrigin } from '../integrations/listed-origins.js'
import type { ListedNames } from '../integrations/listed-origins.js'
import type { NameResolvers } from './name-resolvers.js'
import { nameGroupsOf } from './name-router-feed.js'
import { PENDING_RESOLVERS } from './pending-resolvers.js'
import { ethTestSeam } from './test-seam.js'
import type { PendingPacket } from './pending-resolvers.js'
import type { NameRouterSource } from './name-router-feed.js'
import type { CallKey, ChosenRow } from './chosen-for-call.js'
import { createProtocolAnswerer } from './protocol-answerer.js'
import { answerAddressLookup } from './address-lookup.js'
import type { RowCall } from './row-endpoints.js'
import { retiredSpaces } from './retired-spaces.js'
import type { HandedTo } from './retired-spaces.js'
import { answerReaderWord, readerWordNow } from './reader-word.js'
import type { RelayHostLookup } from '../route/name-relay/relay-lookup.js'
import { createRepliedReaders } from './reader-claims.js'
import type { RepliedClaims } from './reader-claims.js'

/** Where the installed source behind a row of the load order is read from; until it is set, no row is one. */
export type SourceOf = (row: string) => GatherSourceFacts | undefined

/** The provider of the row a claim's handle stands for, while that row is the active, unrevoked protocol row of the scheme in this registry; until it is set, none is. */
export type ProtocolProviderOf = (handle: string, scheme: string, scope: string | undefined, key: CallKey) => string | undefined
/**
 * The "Load sites from" row a handle stands for, when it is a row an integration brought. `key` is what the call says of its load, so the row is told for the site it is made for; `call` is what the row's
 * server is reached for: the route of the call and when it is no longer wanted; without it a row another integration brought is told of no server.
 */
export type ProtocolRowOf = (handle: string, scheme: string, key: CallKey, call?: RowCall) => CallRow | undefined
/** `ProtocolRowOf` as the person's own store answers it: `chosen` says whether the person chose a row for the site the call is made for. */
export type ChosenProtocolRowOf = (handle: string, scheme: string, chosen: ChosenRow, call?: RowCall) => CallRow | undefined

export interface HostAsksOptions {
  /** Reaches the running host with what main tells it unasked (the answer to a call to an Ethereum node, a change of the nodes it reads names through); says nothing when none runs. */
  readonly send?: (message: ToHost) => void
  /** Finds a fresh checkpoint for the light client of Gnosis Chain that is starting; none when it may ask no server. */
  readonly checkpoints?: { readonly fresh: (network: 'gnosis') => Promise<string | undefined> }
  /** The name relay's lookup while it runs, read at each ask; none while no relay does, and the host then looks the name up itself. */
  readonly relayLookup?: () => RelayHostLookup | undefined
  /** The stamp of the space the browser keeps for the page at `origin` on `route`, which a protocol row is handed for a load of it (`verifierMountSpace`); without it a row is handed the host's key. */
  readonly mountSpace?: (origin: string, route: FetchRoute) => string
  /** The partition salt the host was given, which a mount's key is made with: a mount that names an origin is stamped only when its key is the one this salt makes of that origin and route (`keyOf` of `protocol-answerer.ts`). Without it no page load is stamped. */
  readonly partitionSalt?: () => string
  /** Whether main has a load in flight for the page at `origin` on `route`: a mount that names an origin is stamped only for one (`mount-check.ts`). Without it no page load is stamped. */
  readonly inFlight?: (origin: string, route: FetchRoute) => boolean
  /** The name resolvers the build lists that are not added, whose namespaces the host is told are closed: the running browser's own list unless a test gives one. */
  readonly pending?: () => readonly PendingPacket[]
}

export interface HostAsks {
  /** The supervisor's handlers: a wait on a code began or ended, a call to a source (answered through `reply` unless the host that asked has been replaced meanwhile), a call to an Ethereum node or an installed name resolver, a light client's ask for a checkpoint, the host no longer waits for a call; and the names a record may be credited to. */
  events: (reply: (message: ToHost) => void) => {
    integrationNames: () => ReadonlySet<string>
    repliedReaders: RepliedClaims
    codeWait: (wait: CodeWait) => void
    codeCall: (call: CodeCall) => void
    codeCancel: (id: number) => void
    gatherCall: (message: Extract<FromHost, { type: 'gather-call' }>) => void
    gatherCancel: (id: number) => void
    protocolCall: (message: Extract<FromHost, { type: 'protocol-call' }>) => void
    protocolCancel: (id: number) => void
    checkpointWanted: (message: Extract<FromHost, { type: 'checkpoint-wanted' }>) => void
    readerWord: (id: number, row: string) => void
    addressLookup: (id: number, host: string) => void
  }
  /** The Ethereum nodes the host reads names through, in the person's order. */
  readonly ethereumNodes: EthereumNodes
  /** The installed name resolvers the host asks, in the person's order. */
  readonly nameResolvers: NameResolvers
  /** The standards service of the process, once it exists. */
  standardsFrom: (standards: () => StandardsService | undefined) => void
  /** Why a node of the registry cannot answer yet, read from its row's health once the registry exists. */
  nodeStateFrom: (stateOf: (providerId: string) => EthNodeState | undefined) => void
  /** The registry of integrations the groups of name resolvers are read from, once it exists, and the build's list of the packages it carries (`listed`): what tells a name resolver of the build's own from one a person or a site installed (`isListedOrigin`). */
  integrationsFrom: (source: () => NameRouterSource | undefined, listed?: () => ListedNames | undefined) => void
  sourcesFrom: (sourceOf: SourceOf) => void
  /** Which provider answers for the row of a claimed scheme, read at each call. */
  protocolRowsFrom: (providerOf: ProtocolProviderOf, rowOf?: ProtocolRowOf) => void
  /** A host starts: the mounts of an earlier one are read by no other. */
  hostStarting: () => void
  /** The host is gone or sleeps: what it waited on and mounted is forgotten. */
  hostGone: () => void
}

export function createHostAsks (options: HostAsksOptions = {}): HostAsks {
  const send = options.send ?? (() => undefined)
  const { mountSpace, partitionSalt, inFlight } = options
  const checkpoints = options.checkpoints ?? { fresh: async () => undefined }
  let standards: () => StandardsService | undefined = () => undefined
  let sourceOf: SourceOf = () => undefined
  let protocolProviderOf: ProtocolProviderOf = () => undefined
  let protocolRowOf: ProtocolRowOf = () => undefined
  let nodeState: (providerId: string) => EthNodeState | undefined = () => undefined
  let integrations: () => NameRouterSource | undefined = () => undefined
  let listed: () => ListedNames | undefined = () => undefined
  const waits = createCodeWaits({ tracker: () => standards()?.tracker, waitWords: (code) => standards()?.view.lookup(code)?.waitWords })
  const ethereumNodes = createEthereumNodes({
    standards: () => {
      const service = standards()
      return service === undefined ? undefined : { providers: service.providers, groupsOf: (code) => service.view.groupsFor(code) }
    },
    send: (providers) => { send({ type: 'eth-providers', providers }) },
    stateOf: (id) => nodeState(id)
  })
  const toldRows = new Set<string>()
  const nameResolvers = createNameResolvers({
    // The groups the name router holds, read from the same registry and the same list of resolvers not added, so the host asks the rows in the order the router decided a path from, and a namespace the router keeps closed is closed for the host too.
    groups: () => { const source = integrations(); return source === undefined ? [] : nameGroupsOf(source, toldRows, (line) => { console.warn(line) }, [], (options.pending ?? (() => PENDING_RESOLVERS.packets()))()) },
    entryOf: (id, key) => integrations()?.entries().find((entry) => entry.id === id && entry.key === key),
    standsIn: (id) => ethTestSeam()?.namesInPlaceOf === id,
    carried: (entry) => isListedOrigin(listed(), entry.origin),
    // A question the fronts ask after the host is told the list never joins a walk begun before it.
    send: (resolvers) => { send({ type: 'name-resolvers', resolvers }); nameResolversMoved() }
  })
  // What main named to the host as the providers a resolver's reads went through: the host's later word of them is held to it.
  const readers = createRepliedReaders()
  const calls = createCodeCallAnswerer({ router: () => standards()?.router, providerOf: ethereumNodes.providerOf, resolverOf: nameResolvers.routeOf, handleOf: ethereumNodes.handleOf, hasGroup: nameResolvers.hasGroup, reply: send, line: send, replied: readers.note })
  let generation = 0
  // The space a page load hands an integration is the browser's stamp of the page's site, and the sender is told it with its site before the integration is asked.
  const handing = {
    ...(mountSpace === undefined || partitionSalt === undefined ? {} : {
      spaceOf: (origin: string, route: FetchRoute) => ({ space: mountSpace(origin, route), site: mirrorSiteOf(origin) ?? origin }),
      keyOf: (origin: string, route: FetchRoute) => partitionStoreKey(partitionSalt(), partitionOnRoute(route, origin)),
      ...(inFlight === undefined ? {} : { inFlight })
    }),
    handed: (provider: string, space: string, to: HandedTo) => retiredSpaces.hand(provider, space, to),
    log: (line: string) => { console.warn(line) }
  }
  const gathers = createGatherAnswerer({
    call: async (principal, code, fn, args, options) => {
      const service = standards()
      if (service === undefined) throw Object.assign(new Error('the standards have not started'), { code: 'unavailable' })
      return await service.router.callInternal(principal, code, fn, args, options)
    },
    sourceOf: (row) => sourceOf(row),
    ...handing
  })
  const protocols = createProtocolAnswerer({
    call: async (principal, code, fn, args, options) => {
      const service = standards()
      if (service === undefined) throw Object.assign(new Error('the standards have not started'), { code: 'unavailable' })
      return await service.router.callInternal(principal, code, fn, args, options)
    },
    providerOf: (handle, scheme, scope, key) => protocolProviderOf(handle, scheme, scope, key),
    rowOf: (handle, scheme, key, call) => protocolRowOf(handle, scheme, key, call),
    ...handing
  })
  // The row lets go of the mounts made in a space the browser retires; the answerer lets go of them with it, so a read of one is told that nobody holds it and the host mounts the address again.
  retiredSpaces.watch((spaces) => { protocols.retired(spaces) })
  return {
    ethereumNodes,
    nameResolvers,
    events: (reply) => ({
      integrationNames: nameResolvers.names,
      repliedReaders: { of: readers.of, bounded: readers.bounded },
      codeWait: (wait) => { waits.note(wait) },
      codeCall: (call) => { calls.answer(call) },
      codeCancel: (id) => { calls.cancel(id) },
      gatherCall: (message) => {
        const asked = generation
        gathers.answer(message, asked, (line) => { if (asked === generation) reply(line) }).then((answer) => {
          if (asked !== generation) return
          reply(answer.ok ? { type: 'gather-reply', id: message.id, ok: true, value: answer.value } : { type: 'gather-reply', id: message.id, ok: false, code: answer.code })
        }).catch((error: unknown) => { console.error('[verifier] could not answer a source call:', error) })
      },
      gatherCancel: (id) => { gathers.cancel(id) },
      protocolCall: (message) => {
        const asked = generation
        protocols.answer(message, asked, (line) => { if (asked === generation) reply(line) }).then((answer) => {
          if (asked !== generation) return
          reply(answer.ok ? { type: 'protocol-reply', id: message.id, ok: true, value: answer.value } : { type: 'protocol-reply', id: message.id, ok: false, code: answer.code })
        }).catch((error: unknown) => { console.error('[verifier] could not answer a protocol call:', error) })
      },
      protocolCancel: (id) => { protocols.cancel(id) },
      // Whether the word of the reader behind a row counts, as a page's `fetch` is held to it: a read of a principal's code goes through a row only while main says so.
      // A host makes its asks' ids from 1, so an answer that comes after the host was replaced would settle an ask of the next one: it is dropped, as every other answer here is.
      readerWord: (id, row) => {
        const asked = generation
        answerReaderWord(readerWordNow, id, row).then((answer) => {
          if (asked === generation) reply(answer)
        }).catch(() => { console.error('[verifier] a reader answer could not be sent to the host') })
      },
      // The addresses of a name as the name relay finds them. A host makes its asks' ids from 1, so an answer that comes after the host was replaced would settle an ask of the next one for another name: it is dropped.
      addressLookup: (id, host) => {
        const asked = generation
        answerAddressLookup(options.relayLookup?.(), id, host).then((answer) => {
          if (asked === generation) reply(answer)
        }).catch(() => { console.error('[verifier] an address answer could not be sent to the host') })
      },
      checkpointWanted: (message) => {
        const asked = generation
        checkpoints.fresh(message.network).then((root) => {
          if (asked === generation) reply({ type: 'checkpoint-given', id: message.id, ...(root !== undefined && { root }) })
        }).catch((error: unknown) => { console.error('[verifier] could not answer a light client\'s ask for a checkpoint:', error) })
      }
    }),
    standardsFrom: (found) => { standards = found },
    nodeStateFrom: (found) => { nodeState = found },
    integrationsFrom: (found, names) => { integrations = found; if (names !== undefined) listed = names },
    sourcesFrom: (found) => { sourceOf = found },
    protocolRowsFrom: (found, rowOf) => { protocolProviderOf = found; protocolRowOf = rowOf ?? (() => undefined) },
    hostStarting () {
      generation++
      readers.clear()
      gathers.forget()
      protocols.forget()
    },
    hostGone () {
      waits.clear()
      calls.hostGone()
      readers.clear()
      gathers.forget()
      protocols.forget()
    }
  }
}
