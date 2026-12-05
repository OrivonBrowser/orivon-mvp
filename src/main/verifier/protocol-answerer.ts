// Answers the verifier host's calls to the active row of an address scheme. The host is the party being served and the integration the party being
// asked, so this is where each call is held to what the person has on: the row must be the active, unrevoked `protocol` row of that scheme in this
// registry, and a mount id belongs to the provider, host generation, scheme and profile space it was minted for (the row chooses the id, and a row
// that hands one id to two sites must not let one site's read reach the other's mount). Every row is asked this way, whatever it is.

import { randomBytes } from 'node:crypto'
import type { Principal } from '../../broker/policy/principal.js'
import type { CallRow } from '../../contracts/index.js'
import { GATHER_FAILURES, PROTOCOL_CODE } from '../../protocols/verifier-host/protocol.js'
import type { CallProgressMessage, FetchRoute, FromHost, GatherFailure, ToHost } from '../../protocols/verifier-host/protocol.js'
import type { InternalCallOptions } from '../standards/standard-router.js'

/** The most mounts remembered for one provider, as for a source that runs as a page: a row that mints more than that is read only from the ones it minted last or the host read last, and never costs another row a mount. */
export const MAX_BOUND_PROTOCOL_MOUNTS = 2048
/** The most providers whose mounts are remembered; the one used least recently is let go of past it, so the integrations of scopes that ended do not add up. */
const MAX_PROVIDER_MOUNT_TABLES = 256
/**
 * The most calls one profile space has open to one provider, counting a call the host cancelled or the router gave up waiting for until the router lets go of the
 * provider's work for it: the router counts the work of a provider that does not end, shared by every space, against `USE_LIMITS.inFlightPerCode`, so one space may not
 * hold all of them.
 */
export const MAX_PARTITION_PROTOCOL_CALLS = 4

type Message = Extract<FromHost, { type: 'protocol-call' }>
export type ProtocolAnswer = { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: GatherFailure }
export type ProtocolReply = Extract<ToHost, { type: 'protocol-reply' }>

export interface ProtocolAnswererDeps {
  /** The standards' internal door (`StandardRouter.callInternal`). */
  readonly call: (principal: Principal, code: string, fn: string, args: readonly unknown[], options: InternalCallOptions) => Promise<unknown>
  /**
   * The provider of the row `handle` stands for, while that row is the active, unrevoked `protocol` row of `scheme` in the registry of this process, or the
   * integration of the live scope `scope` names when `handle` is that scope's; undefined for any other.
   */
  readonly providerOf: (handle: string, scheme: string, scope: string | undefined) => string | undefined
  /** The "Load sites from" row `handle` stands for, when it is a row an integration brought: told to that integration on a `canonical` or `mount` call, as `IntegrationCallContext.row`. Undefined for the claim of a scheme itself, whose calls serve no row. */
  readonly rowOf?: (handle: string, scheme: string) => CallRow | undefined
  /**
   * The stamp of the space the browser keeps for the page at `origin` on `route`, with the top-level site it counts for, made as a code stamp is (the partition's name and the generation a Delete of the
   * site raised): the row is handed it, never the host's key, so a Delete retires it and the next load is handed another. Throws when none can be named (code storage is stopped): the load is then served under a fresh key made for it alone, handed to no sender, and keeps nothing. Without it a mount is handed the host's key.
   */
  readonly spaceOf?: (origin: string, route: FetchRoute) => { readonly space: string, readonly site?: string }
  /**
   * The key the host holds the mount of the page at `origin` on `route` to, as it makes it from the salt main gave it (`partitionStoreKey` of `partitionOnRoute`). A mount that names an origin
   * is stamped only when the key it carries is this one, so the call's own partition must be the key of the origin it names. Without it no mount that names an origin is stamped.
   */
  readonly keyOf?: (origin: string, route: FetchRoute) => string
  /**
   * Told of each space a `mount` hands `provider` (never an empty one), with the site it counts for when it names one, so the provider hears when the browser retires it. A throw, or a rejection, refuses the mount:
   * the sender cannot keep more for the site, so no space goes out that a Delete could not find.
   */
  readonly handed?: (provider: string, space: string, site?: string) => void | Promise<void>
  /** Told a line, once each time the browser stops being able to name a page's space and once when it can again, with how many loads went without one, for the report. */
  readonly log?: (line: string) => void
}

export interface ProtocolAnswerer {
  /** `generation` counts the hosts started: a mount of an earlier host is not read by a later one. `line` tells the host what the row says of the call, while it is open, when the host asked for it. */
  answer: (message: Message, generation: number, line?: (message: CallProgressMessage) => void) => Promise<ProtocolAnswer>
  /** The host no longer waits for the call `id`. */
  cancel: (id: number) => void
  /** The host is gone: its calls are stopped and its mounts forgotten. */
  forget: () => void
}

interface Bound {
  readonly generation: number
  readonly partition: string
  readonly scheme: string
  /** The scope the mount was made for: a read of it is answered for that scope alone, so a mount a scope made is never read once its token is another's. */
  readonly scope: string | undefined
}

const codeOf = (error: unknown): GatherFailure => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return GATHER_FAILURES.find((known) => known === code) ?? 'unavailable'
}

export function createProtocolAnswerer ({ call, providerOf, rowOf, spaceOf, keyOf, handed, log }: ProtocolAnswererDeps): ProtocolAnswerer {
  const open = new Map<number, AbortController>()
  /** The mounts of each provider, by id, the one read or minted least recently first; a provider's table is the one its own mounts fill. */
  const bound = new Map<string, Map<string, Bound>>()
  /** The calls of each profile space to each provider that are open or counted still, by provider and space. */
  const counted = new Map<string, number>()

  const tableOf = (provider: string): Map<string, Bound> => {
    const held = bound.get(provider)
    if (held !== undefined) bound.delete(provider)
    else if (bound.size >= MAX_PROVIDER_MOUNT_TABLES) bound.delete(bound.keys().next().value as string)
    const table = held ?? new Map<string, Bound>()
    bound.set(provider, table)
    return table
  }

  const bind = (provider: string, id: string, value: Bound): boolean => {
    const table = tableOf(provider)
    const held = table.get(id)
    // The same id for a second mount in the same space is the row's business; in another space it would let one read reach the other's files.
    if (held !== undefined && held.generation === value.generation) {
      if (held.partition !== value.partition || held.scheme !== value.scheme) return false
      // Another scope of the row's own space: the one the id was made for has ended, and a read under its token is refused before it gets here.
      table.delete(id)
      table.set(id, held.scope !== value.scope ? value : held)
      return true
    }
    table.delete(id)
    if (held === undefined && table.size >= MAX_BOUND_PROTOCOL_MOUNTS) table.delete(table.keys().next().value as string)
    table.set(id, value)
    return true
  }

  /** The mount `id` of `provider`, moved to the end of its table as the one read last. */
  const touch = (provider: string, id: string, held: Bound): void => {
    const table = tableOf(provider)
    table.delete(id)
    table.set(id, held)
  }

  /** The page loads served since the browser could last name a space, each under a key made for it alone and handed to no sender. */
  let unspaced = 0
  const noteSpaced = (): void => {
    if (unspaced === 0) return
    log?.(`[verifier] the browser can name the space of a page load again; ${String(unspaced)} loads of an address scheme went without one and kept nothing`)
    unspaced = 0
  }
  const noteUnspaced = (error: unknown): void => {
    if (unspaced++ > 0) return
    const why = error instanceof Error ? error.message.slice(0, 200) : 'the cause is not known'
    log?.(`[verifier] the browser cannot name the space of a page load (${why}): loads of an address scheme are served with nothing kept for their site until it can, 1 so far`)
  }

  const give = (space: string): void => {
    const left = (counted.get(space) ?? 1) - 1
    if (left > 0) counted.set(space, left)
    else counted.delete(space)
  }

  return {
    async answer (message, generation, line) {
      const provider = providerOf(message.row, message.scheme, message.scope)
      if (provider === undefined) return { ok: false, code: 'denied' }
      const { call: asked, scheme } = message
      let args: readonly unknown[]
      if (asked.fn === 'canonical') {
        args = [scheme, asked.name]
      } else if (asked.fn === 'mount') {
        if (asked.partition !== message.partition) return { ok: false, code: 'denied' }
        let space = asked.partition
        let site: string | undefined
        let hand = space !== ''
        // A page's space is the browser's stamp of its origin, with the generation a Delete raised; the host's key is only how this mount is held to the space it was made in.
        if (message.origin !== undefined && spaceOf !== undefined) {
          const route = message.route ?? 'direct'
          // The origin is stamped only when the call's own partition is the key the host holds that origin's mounts to on this route: a call that names one site's origin under another key is refused, and nothing is handed.
          let key: string | undefined
          try { key = keyOf?.(message.origin, route) } catch { return { ok: false, code: 'unavailable' } }
          if (key === undefined || message.partition !== key) return { ok: false, code: 'denied' }
          let named: { readonly space: string, readonly site?: string } | undefined
          try { named = spaceOf(message.origin, route) } catch (error) { noteUnspaced(error) }
          if (named === undefined) {
            // Code storage is stopped (or the space cannot be named): the load is served under a key made for it alone and handed to no sender, as a load with no profile space is, so it keeps nothing a Delete could not find.
            space = randomBytes(32).toString('base64url')
            hand = false
          } else {
            ({ space, site } = named)
            hand = space !== ''
            noteSpaced()
          }
        }
        if (hand) {
          try { await handed?.(provider, space, site) } catch { return { ok: false, code: 'unavailable' } }
        }
        args = [scheme, asked.name, space]
      } else {
        const held = bound.get(provider)?.get(asked.mountId)
        if (held === undefined || held.generation !== generation || held.partition !== message.partition || held.scheme !== scheme || held.scope !== message.scope) return { ok: false, code: 'denied' }
        touch(provider, asked.mountId, held)
        args = [asked.mountId, asked.path, asked.query, asked.offset, asked.length, ...(asked.form === undefined ? [] : [asked.form])]
      }
      // Only the two calls that name an address serve a row; a read serves the mount a call of one made.
      // The channel carries data to a document: what a call is told of its row is the id and the integration's own word, and the fetch an endpoint row holds stays in main.
      const found = asked.fn === 'read' ? undefined : rowOf?.(message.row, scheme)
      const row = found === undefined ? undefined : { id: found.id, ...(found.own === undefined ? {} : { own: found.own }) }
      const space = `${provider}\n${message.partition}`
      const busy = counted.get(space) ?? 0
      if (busy >= MAX_PARTITION_PROTOCOL_CALLS) return { ok: false, code: 'limit' }
      counted.set(space, busy + 1)
      const working: Promise<void>[] = []
      const controller = new AbortController()
      open.set(message.id, controller)
      // Only while the call is open: a line that comes after the reply, or after the host stopped waiting, is not told.
      const progress = message.progress === true && line !== undefined
        ? (detail: string, fraction?: number): void => { if (open.get(message.id) === controller) line({ type: 'call-progress', kind: 'protocol', id: message.id, detail, ...(fraction === undefined ? {} : { fraction }) }) }
        : undefined
      try {
        const value = await call('internal:verifier', PROTOCOL_CODE, asked.fn, args, { onBehalfOf: message.onBehalfOf, provider, signal: controller.signal, onWork: (ended) => { working.push(ended) }, ...(progress === undefined ? {} : { progress }), ...(row === undefined ? {} : { row }), ...(message.route === undefined ? {} : { tunnel: message.route }) })
        if (asked.fn === 'mount') {
          const mountId = typeof value === 'object' && value !== null ? (value as { mountId?: unknown }).mountId : undefined
          // A mount that answers with a problem minted no id, so there is nothing to bind.
          if (mountId !== undefined && mountId !== null && (typeof mountId !== 'string' || !bind(provider, mountId, { generation, partition: message.partition, scheme, scope: message.scope }))) return { ok: false, code: 'invalid' }
        }
        return { ok: true, value }
      } catch (error) {
        return { ok: false, code: codeOf(error) }
      } finally {
        open.delete(message.id)
        // The host's deadline and the router's both end the wait and not a provider that hangs: the call counts until the router lets go of the provider's work for it.
        if (working.length === 0) give(space)
        else void Promise.all(working).then(() => { give(space) }) // orivon:floating-ok -- each promise of `working` only settles when a slot is freed and never rejects
      }
    },
    cancel (id) {
      open.get(id)?.abort()
    },
    forget () {
      for (const controller of open.values()) controller.abort()
      open.clear()
      bound.clear()
    }
  }
}
