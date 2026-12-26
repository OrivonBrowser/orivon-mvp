// What the node's page answers of `IPFS_0_2`'s and `IPFS_0_3`'s publish and address groups: a folder the site keeps announced from this computer, the lasting names (IPNS keys) it makes and the records it hands in. The
// person's yes is the gate's, said before a marked call reaches this page (`provide`, `namePublish`), and the check of what is published is the answering integration's own: this page keeps what only it can: that visitors
// have a way to reach this computer (a relay the person named, or the router's port), that the person keeps published sites announced, and that a folder is one the caller keeps in its own space. A site's names are
// under its id (`IntegrationCallContext.siteId`): the keys the node made for it stay in reach across a Clear, and a call that carries no id has no keys to make or list. Only a folder in the caller's own space is
// announced or named, and anything else is as unknown as one never imported.
import type { IntegrationCallContext, IntegrationImplementation } from '../../../contracts/index.js'
import { reachOf } from './reach.js'
import type { NodeReach, Reach } from './reach.js'
import { KEY_LABEL, MAX_KEYS, MAX_NAME_LIFETIME_SECONDS, NAME_LIFETIME_DEFAULT_SECONDS } from '../integration/keep-protocol.js'
import type { IpfsKey, IpfsProvided, IpfsPublished } from '../integration/keep-protocol.js'
import { NO_WAY_WORDS, PAUSED_WORDS, keepWordsOf, lacksWords } from '../integration/keep-words.js'
import { MAX_PEER_ADDRESS } from '../integration/keep-protocol.js'
import type { CodeFailure } from '../../../protocols/verifier-host/protocol.js'
import type { MappingState } from './reach.js'
import { unsentOf } from './keep.js'
import type { Keeps } from './keep.js'
import type { PublishOps } from './publish.js'
import type { SiteNames } from './site-names.js'
import { counting } from './publish-notes.js'
import type { PublishNotes } from './publish-notes.js'
import type { PublishOutcome } from '../publish-report.js'
import { canonicalCid } from './read.js'

/** The most sites `published` lists. */
export const MAX_LISTED_SITES = 256
/** How long a call that names no deadline waits for the node. */
const CALL_MS = 60_000

export interface AnnounceDeps {
  readonly node: PublishOps
  readonly names: SiteNames
  readonly keeps: Pick<Keeps, 'pins'>
  /** Whether the person keeps published sites announced; off, nothing is announced, named or listed as announced. */
  readonly announcing: () => boolean
  /** Whether the person has named a relay the node publishes through. */
  readonly relaySet: () => boolean
  /** Whether the router may be asked for a port: the other way for visitors to reach this computer. The person's choice is on and the host has one; what the router said of the grant is `denied`. */
  readonly portOpens: () => boolean
  /** Whether the router's last word was that the person took the grant back: the port is no way to be reached until an ask is answered. */
  readonly denied: () => boolean
  /** Asks the router again before an announce goes on, so a grant taken back, or given back, is read now. Asked nothing new of a router that holds the port. Never rejects. */
  readonly recheck: () => Promise<void>
  /** Where the router stands, and whether the node has run long enough for its peers' answers to count. */
  readonly mapping: () => MappingState
  readonly settled: () => boolean
  /** The person's yes is in and the node is about to announce: the port is asked for and the node is started with it. Never rejects. */
  readonly yes: () => Promise<void>
  /** What the node announces or names may have changed: whoever holds the node awake can look again. Never rejects. */
  readonly changed: () => void
  /** What the calls ended with are counted here, for the report; none counts nothing. */
  readonly notes?: PublishNotes
  /** `orivonIntegration.refusal`, `.limit`, `.unavailable` and `.unsent`. */
  readonly refusal: (reason: string) => Error
  readonly limit: (reason: string) => Error
  readonly unavailable: (words: string) => Error
  readonly unsent: (words: string) => Error
}

export interface Announced {
  readonly IPFS_0_2: IntegrationImplementation
  readonly IPFS_0_3: IntegrationImplementation
  /** Whether the node announces `cid` for the caller's space now. A node that cannot be asked is `unavailable`; one that runs without having been started to publish announces nothing. */
  readonly announces: (context: IntegrationCallContext, cid: unknown) => Promise<boolean>
}

const msOf = (context: IntegrationCallContext): number => Number.isFinite(context.deadlineAt) ? Math.max(1, context.deadlineAt - Date.now()) : CALL_MS
const text = (value: unknown): string => typeof value === 'string' ? value : ''

export function createAnnounced (deps: AnnounceDeps): Announced {
  /** How each error this page made ended its call, so that a call counted as it ends says how: an error from anywhere else is the node's not answering. */
  const made = new WeakMap<object, PublishOutcome>()
  const marked = (error: Error, outcome: PublishOutcome): Error => { made.set(error, outcome); return error }
  const refusal = (reason: string): Error => marked(deps.refusal(reason), 'invalid')
  const limit = (reason: string): Error => marked(deps.limit(reason), 'limit')
  const unavailable = (words: string): Error => marked(deps.unavailable(words), words === NO_WAY_WORDS ? 'no-way' : words === PAUSED_WORDS ? 'paused' : 'unavailable')
  /** The error of a call refused before anything was sent to the node: a write ends `unavailable` with it and no other provider is handed the call, and a read ends `unavailable` as with any other. */
  const unsent = (words: string): Error => marked(deps.unsent(words), words === NO_WAY_WORDS ? 'no-way' : words === PAUSED_WORDS ? 'paused' : 'unavailable')
  const hasWay = (): boolean => deps.relaySet() || (deps.portOpens() && !deps.denied())
  const needSwitch = (): void => { if (!deps.announcing()) throw unsent(PAUSED_WORDS) }
  /** What asking the router cannot change: a relay is named or the router may be asked at all. */
  const needWay = (): void => { if (!deps.relaySet() && !deps.portOpens()) throw unsent(NO_WAY_WORDS); needSwitch() }
  /**
   * The way to be reached as it stands now: with no relay named the router is asked again, so a grant the person took back since the last ask refuses the call here and one given back lets it through. It goes after every check that
   * can refuse a call for another reason, so a call refused anyway asks no router, and a refusal is before anything is sent to the node.
   */
  async function needWayNow (): Promise<void> {
    if (!deps.relaySet() && deps.portOpens()) await deps.recheck()
    if (!hasWay()) throw unsent(NO_WAY_WORDS)
  }
  const refused = (): Error => refusal('the request was refused')
  const stopped = (context: IntegrationCallContext): void => { if (context.signal.aborted) throw marked(deps.unavailable(''), 'stopped') }

  /** What a failed reply says to the caller: a folder or key the page does not hold is as unknown as one never made, and an `unavailable` says the page's reason only when it is one of the closed words a site can act on. */
  function fails (failure: CodeFailure, reason: string, sentNothing = false): never {
    if (failure === 'refused' || failure === 'not-found') throw refused()
    if (failure === 'limit') throw limit('the answer is over the limit')
    throw sentNothing ? unsent(keepWordsOf(reason) ?? '') : unavailable(keepWordsOf(reason) ?? '')
  }
  /** `mayBeUnsent` is false for a call that has run `opened`: it asks the router for a port and restarts the node before the node is asked, so a refusal after it is not a call that sent nothing. */
  const published = async (context: IntegrationCallContext, op: Parameters<PublishOps['run']>[0]['op'], siteId = context.siteId, mayBeUnsent = true): Promise<IpfsPublished> => {
    const space = context.partition
    if (space === undefined) throw refusal('a node keeps content only in the space of a site that asks')
    const reply = await deps.node.run({ space, siteId, op, deadlineMs: msOf(context), cancelled: context.signal })
    if (reply.ok) return reply.published
    // A page reads only a closed set of words, so what the node said is told here.
    console.error(`[ipfs-announce] ${op.op} failed: ${reply.failure}: ${reply.reason}`)
    return fails(reply.failure, reply.reason, mayBeUnsent && unsentOf(reply))
  }
  /** A call that serves no site, or one the browser gave no id: it has no name or key of its own. */
  const noId = (context: IntegrationCallContext): boolean => context.partition === undefined || context.siteId === undefined
  const needId = (context: IntegrationCallContext): void => { if (noId(context)) throw refusal('a name is kept only for the site that asks') }
  /** A call that serves no site (the browser's own test of the node at install) has no folder to announce and no name to keep: it is refused before the checks of the person's settings. */
  const needSpace = (context: IntegrationCallContext): void => { if (context.partition === undefined) throw refusal('a node keeps content only in the space of a site that asks') }

  /** Whether `cid` is a root the caller keeps in its own space. A node that cannot say is `unavailable`, never "not kept". */
  async function keeps (context: IntegrationCallContext, cid: string): Promise<boolean> {
    if (context.partition === undefined) throw refused()
    const reply = await deps.keeps.pins(context.partition, context.signal)
    return reply.ok ? reply.pins.some((pin) => pin.cid === cid) : fails(reply.failure, reply.reason, unsentOf(reply))
  }

  /** What the node announces for the caller, or `idle` for a node that runs without having been started to publish (the person's first yes does that): an answer, no failure. */
  async function providedOrIdle (context: IntegrationCallContext): Promise<({ readonly provided: readonly IpfsProvided[] } & NodeReach) | 'idle'> {
    const space = context.partition
    if (space === undefined) throw refused()
    const reply = await deps.node.run({ space, op: { op: 'provided' }, deadlineMs: msOf(context), cancelled: context.signal })
    if (reply.ok) return reply.published.op === 'provided' ? reply.published : fails('unavailable', '')
    return reply.failure === 'unavailable' && reply.reason === lacksWords('provide') ? 'idle' : fails(reply.failure, reply.reason, unsentOf(reply))
  }
  const announcedRoots = async (context: IntegrationCallContext): Promise<readonly IpfsProvided[]> => {
    const found = await providedOrIdle(context)
    return found === 'idle' ? [] : found.provided
  }
  async function keysOf (context: IntegrationCallContext): Promise<readonly IpfsKey[]> {
    needId(context)
    const answer = await published(context, { op: 'keys' })
    return answer.op === 'keys' ? answer.keys : fails('unavailable', '')
  }
  /** The person said yes to this announce: the port is opened and the node started with it, so the announce that follows is made by a node that can be reached. */
  async function opened (): Promise<void> {
    try { await deps.yes() } catch (error) { console.error('[ipfs-announce] opening the port after a yes failed:', error) }
  }

  function reachFrom (answer: NodeReach, asked: boolean): Reach {
    return reachOf({ announcing: deps.announcing(), tunnel: false, relay: deps.relaySet(), mapping: deps.mapping(), reachable: answer.reachable, punch: answer.punch, settled: !asked || deps.settled() })
  }

  const publish: IntegrationImplementation = {
    provide: async (context: IntegrationCallContext, raw: unknown) => {
      needSpace(context)
      const cid = canonicalCid(text(raw)) ?? (() => { throw refused() })()
      needWay()
      if (!await keeps(context, cid)) throw refused()
      await needWayNow()
      stopped(context)
      await opened()
      stopped(context)
      const answer = await published(context, { op: 'provide', cid }, context.siteId, false)
      if (answer.op !== 'provide') return fails('unavailable', '')
      deps.changed()
      return { verdict: 'ok', blocks: answer.blocks, bytes: answer.bytes }
    },
    unprovide: async (context: IntegrationCallContext, raw: unknown) => {
      const cid = canonicalCid(text(raw)) ?? (() => { throw refused() })()
      const space = context.partition
      if (space === undefined) throw refused()
      const reply = await deps.node.run({ space, op: { op: 'unprovide', cid }, deadlineMs: msOf(context), cancelled: context.signal })
      if (reply.ok) { deps.changed(); return true }
      if (reply.failure === 'not-found') return false
      return fails(reply.failure, reply.reason, unsentOf(reply))
    },
    published: async (context: IntegrationCallContext) => {
      const space = context.partition
      // A call that serves no site (the browser's own test of the node at install) has no folder kept: it is told none, as `pins` tells it, and the node is not asked.
      const pins = space === undefined ? { ok: true as const, pins: [] } : await deps.keeps.pins(space, context.signal)
      if (!pins.ok) return fails(pins.failure, pins.reason, unsentOf(pins))
      const roots = pins.pins.map((pin) => pin.cid).slice(0, MAX_LISTED_SITES)
      // With no way to be reached, or with announcing switched off, the node announces nothing and has no routes to ask: every root is held here and that is all. So it is for a node not started to publish yet.
      const asked = space !== undefined && hasWay() && deps.announcing()
      const found = asked ? await providedOrIdle(context) : undefined
      const idle = found === 'idle'
      const announced: { readonly provided: readonly IpfsProvided[] } & NodeReach = found === undefined || idle ? { provided: [], reachable: false } : found
      const keys = found === undefined || context.siteId === undefined ? [] : await keysOf(context)
      const sites = roots.map((cid) => {
        const entry = announced.provided.find((item) => item.cid === cid)
        return {
          cid,
          held: 'this-computer' as const,
          announced: entry === undefined ? 'no' as const : entry.announced === null ? 'pending' as const : 'yes' as const,
          names: keys.filter((key) => key.cid === cid).map((key) => key.name),
          pin: { state: 'none' as const }
        }
      })
      const reach = reachFrom(announced, asked && !idle)
      // What the report says of being reached is the last reading of a site's own call; the browser's test of the node at install serves no site and says nothing of it.
      if (space !== undefined) deps.notes?.reached(reach)
      return { relay: deps.relaySet() && deps.announcing() ? 'set' : 'none', reachable: announced.reachable, ...reach, sites }
    }
  }

  const lifetimeOf = (options: unknown): number | undefined => {
    const asked = (options as { readonly lifetime?: number } | undefined)?.lifetime
    if (asked === undefined || asked === NAME_LIFETIME_DEFAULT_SECONDS) return undefined
    if (!(Number.isSafeInteger(asked) && asked >= 1 && asked <= MAX_NAME_LIFETIME_SECONDS)) throw refused()
    return asked
  }
  const namePublish = (withPut: boolean) => async (context: IntegrationCallContext, label: unknown, raw: unknown, options?: unknown) => {
    needSpace(context)
    if (!KEY_LABEL.test(text(label))) throw refused()
    const cid = canonicalCid(text(raw)) ?? (() => { throw refused() })()
    const lifetimeSeconds = withPut ? lifetimeOf(options) : undefined
    needSwitch()
    // Only the caller's own key, and only a folder in its own space: anything else is as unknown as one never made or imported.
    if (!(await keysOf(context)).some((key) => key.label === label)) throw refused()
    if (!await keeps(context, cid)) throw refused()
    // A name for a folder not announced yet is the first word of it on the network: it needs a way to be reached, and the person's yes (the gate's) opens the port.
    let asked = false
    if (!(await announcedRoots(context)).some((item) => item.cid === cid)) {
      await needWayNow()
      stopped(context)
      await opened()
      asked = true
    }
    stopped(context)
    const answer = await published(context, { op: 'name-publish', label: text(label), cid, ...(lifetimeSeconds !== undefined && { lifetimeSeconds }) }, context.siteId, !asked)
    if (answer.op !== 'name-publish') return fails('unavailable', '')
    deps.changed()
    // IPFS_0_2's namePublish result has no `put`: only IPFS_0_3 says how far the put got.
    return { verdict: 'ok', name: answer.name, sequence: answer.sequence, peers: answer.peers, ...(withPut && answer.put !== undefined && { put: answer.put }) }
  }

  const address: IntegrationImplementation = {
    keyCreate: async (context: IntegrationCallContext, label: unknown) => {
      needSpace(context)
      if (!KEY_LABEL.test(text(label))) throw refused()
      needSwitch()
      needId(context)
      const answer = await published(context, { op: 'key-create', label: text(label) })
      if (answer.op !== 'key-create') return fails('unavailable', '')
      deps.changed()
      return { label: answer.label, name: answer.name }
    }
  }
  const address3: IntegrationImplementation = {
    peerAddresses: async (context: IntegrationCallContext) => {
      needSpace(context)
      needSwitch()
      // The peer id is one every site would read and the address is this computer's: a site learns them only once it announces a folder, which already hands both to every peer that asks who provides it.
      const found = await providedOrIdle(context)
      if (found === 'idle' || found.provided.length === 0 || !found.reachable) return { peer: '', addresses: [] }
      const reply = await deps.node.addresses(context.signal, msOf(context))
      return reply.ok ? { peer: reply.peer, addresses: reply.addresses.filter((address) => address.length <= MAX_PEER_ADDRESS) } : fails(reply.failure, reply.reason, unsentOf(reply))
    },
    namePut: async (context: IntegrationCallContext, name: unknown, record: unknown, options?: unknown) => {
      needId(context)
      needSwitch()
      const every = (options as { readonly every?: number } | undefined)?.every
      const reply = await deps.names.put(context.siteId as string, text(name), record as Uint8Array, every, context.signal, msOf(context))
      if (!reply.ok) return fails(reply.failure, reply.reason, unsentOf(reply))
      const answer = reply.published
      if (answer.op !== 'name-put') return fails('unavailable', '')
      if (answer.verdict === 'stale') return { verdict: 'stale', ...(answer.highest !== undefined && { highest: answer.highest }) }
      if (every !== undefined) deps.changed()
      return { verdict: 'ok', ...(answer.sequence !== undefined && { sequence: answer.sequence }), validUntil: answer.validUntil, checked: answer.checked, put: answer.put, ...(answer.peers !== undefined && { peers: answer.peers }) }
    },
    nameKept: async (context: IntegrationCallContext) => {
      if (noId(context)) return []
      needSwitch()
      const reply = await deps.names.kept(context.siteId as string, context.signal)
      return reply.ok && reply.published.op === 'name-kept' ? reply.published.kept : reply.ok ? fails('unavailable', '') : fails(reply.failure, reply.reason, unsentOf(reply))
    },
    nameUnkeep: async (context: IntegrationCallContext, name: unknown) => {
      needId(context)
      needSwitch()
      const reply = await deps.names.unkeep(context.siteId as string, text(name))
      if (!reply.ok) return fails(reply.failure, reply.reason, unsentOf(reply))
      if (reply.published.op !== 'name-unkeep') return fails('unavailable', '')
      if (reply.published.kept) deps.changed()
      return reply.published.kept
    },
    keys: async (context: IntegrationCallContext) => {
      if (noId(context)) return []
      needSwitch()
      return (await keysOf(context)).slice(0, MAX_KEYS).map((key) => ({
        label: key.label,
        name: key.name,
        ...(key.cid !== null && { cid: key.cid }),
        ...(key.sequence !== null && { sequence: key.sequence }),
        ...(key.published !== null && { published: key.published })
      }))
    }
  }
  const outcomeOf = (error: unknown): PublishOutcome => typeof error === 'object' && error !== null ? made.get(error) ?? 'failed' : 'failed'
  const counted = (implementation: IntegrationImplementation): IntegrationImplementation => deps.notes === undefined ? implementation : counting(implementation, deps.notes, outcomeOf)
  return {
    IPFS_0_2: counted({ ...publish, ...address, namePublish: namePublish(false) }),
    IPFS_0_3: counted({ ...publish, ...address, ...address3, namePublish: namePublish(true) }),
    announces: async (context, raw) => {
      const cid = canonicalCid(text(raw))
      if (cid === undefined || context.partition === undefined) return false
      return (await announcedRoots(context)).some((item) => item.cid === cid)
    }
  }
}


