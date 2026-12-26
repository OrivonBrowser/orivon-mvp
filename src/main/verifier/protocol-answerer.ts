// Answers the verifier host's calls to the active row of an address scheme. The host is the party being served and the integration the party being
// asked, so this is where each call is held to what the person has on: the row must be the active, unrevoked `protocol` row of that scheme in this
// registry, and a mount id belongs to the provider, host generation, scheme and profile space it was minted for (the row chooses the id, and a row
// that hands one id to two sites must not let one site's read reach the other's mount). A call of a load in a tunnel names it, and goes to the router with it, so the
// row's instance on that tunnel answers and what the instance asks leaves by the tunnel too. Every row is asked this way, whatever it is.

import type { Principal } from '../../broker/policy/principal.js'
import type { CallRow } from '../../contracts/index.js'
import { GATHER_FAILURES, PROTOCOL_CODE } from '../../protocols/verifier-host/protocol.js'
import type { CallProgressMessage, FetchRoute, FromHost, GatherFailure, ToHost } from '../../protocols/verifier-host/protocol.js'
import type { InternalCallOptions } from '../standards/standard-router.js'
import type { CallKey } from './chosen-for-call.js'
import type { RowCall } from './row-endpoints.js'
import { handRecorder } from './hand-recorder.js'
import type { SpaceHanded } from './hand-recorder.js'
import { addressesOf } from './mount-addresses.js'
import { createMountCheck } from './mount-check.js'
import type { MountCheckDeps } from './mount-check.js'

/** The most mounts remembered for one provider, as for a source that runs as a page: a row that mints more than that is read only from the ones it minted last or the host read last, and never costs another row a mount. */
export const MAX_BOUND_PROTOCOL_MOUNTS = 2048
/** The most providers whose mounts are remembered; the one used least recently is let go of past it, so the integrations of scopes that ended do not add up. */
const MAX_PROVIDER_MOUNT_TABLES = 256
/**
 * The most calls one profile space has open to one provider, counting a call the host cancelled or the router gave up waiting for until the router lets go of the
 * provider's work for it: the router counts the work of a provider that does not end, shared by every space, against `USE_LIMITS.inFlightPerCode`, so one space may not
 * hold all of them. The verifier host asks no more than this many at once for one space (`SPACE_CALLS_AT_ONCE`): a host that asked for more would be refused `limit` for what it queues.
 */
export const MAX_PARTITION_PROTOCOL_CALLS = 6

type Message = Extract<FromHost, { type: 'protocol-call' }>
export type ProtocolAnswer = { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: GatherFailure }
export type ProtocolReply = Extract<ToHost, { type: 'protocol-reply' }>

/** `spaceOf` and `keyOf` are the mount check's (`mount-check.ts`); a `spaceOf` that throws because code storage is stopped serves the load under a fresh key made for it alone, handed to no sender. */
export interface ProtocolAnswererDeps extends MountCheckDeps {
  /** The standards' internal door (`StandardRouter.callInternal`). */
  readonly call: (principal: Principal, code: string, fn: string, args: readonly unknown[], options: InternalCallOptions) => Promise<unknown>
  /**
   * The provider of the row `handle` stands for, while that row is the active, unrevoked `protocol` row of `scheme` in the registry of this process, or the
   * integration of the live scope `scope` names when `handle` is that scope's; undefined for any other.
   */
  readonly providerOf: (handle: string, scheme: string, scope: string | undefined, key: CallKey) => string | undefined
  /** The "Load sites from" row `handle` stands for, when it is a row an integration brought: told to that integration on a `canonical` or `mount` call, and on a `read` of a mount made for a row with a server, as `IntegrationCallContext.row`. Undefined for the claim of a scheme itself, whose calls serve no row. */
  readonly rowOf?: (handle: string, scheme: string, key: CallKey, call: RowCall) => CallRow | undefined
  /**
   * Told of each space a `mount` hands `provider` (never an empty one), with the site it counts for when it names one, and of the route of the host that answers the mount: its instance on a tunnel, or none for its
   * own host. The provider says which host it asked (`InternalCallOptions.hostAsked`), which is not always the route of the load (a host that leaves by the tunnel the load is on answers it itself), and only that host
   * is told the space is retired. The provider waits for it before it sends the call, and a throw or a rejection refuses the call: the sender cannot keep more for the site, so no space goes out that a Delete could not find.
   */
  readonly handed?: SpaceHanded
}

export interface ProtocolAnswerer {
  /** `generation` counts the hosts started: a mount of an earlier host is not read by a later one. `line` tells the host what the row says of the call, while it is open, when the host asked for it. */
  answer: (message: Message, generation: number, line?: (message: CallProgressMessage) => void) => Promise<ProtocolAnswer>
  /** The host no longer waits for the call `id`. */
  cancel: (id: number) => void
  /** The browser retired these spaces (a Delete of a site, a Clear): the mounts made in them are no longer held, so a read of one is refused as one of a mount nobody holds, and the host mounts again. */
  retired: (spaces: readonly string[]) => void
  /** The host is gone: its calls are stopped and its mounts forgotten. */
  forget: () => void
}

interface Bound {
  readonly generation: number
  /** The handle of the row the mount was made for: a read of it is answered for that row alone, so the server a read is carried to is the one the mount was made through. */
  readonly row: string
  /** Whether that row brought a server of another integration's, which a read of the mount is carried to through a fetch of its own. */
  readonly server: boolean
  /** The space the row was handed for the mount, which the browser retires as a whole. */
  readonly space: string
  readonly partition: string
  readonly scheme: string
  /** The addresses the id was handed out for (`mount-addresses.ts`). */
  readonly names: ReadonlySet<string>
  /** The scope the mount was made for: a read of it is answered for that scope alone, so a mount a scope made is never read once its token is another's. */
  readonly scope: string | undefined
  /** The route the mount was stamped for: a read of it is answered on that route alone, so a mount made on one tunnel is never read on another or directly. */
  readonly route: FetchRoute
  /** The start of the row's host that answered the mount, when it runs as a host: one started afresh holds none of the mounts of the one before. */
  readonly host: object | undefined
}

const codeOf = (error: unknown): GatherFailure => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return GATHER_FAILURES.find((known) => known === code) ?? 'unavailable'
}

export function createProtocolAnswerer ({ call, providerOf, rowOf, spaceOf, keyOf, inFlight, handed, log }: ProtocolAnswererDeps): ProtocolAnswerer {
  const checkMount = createMountCheck({ ...(spaceOf === undefined ? {} : { spaceOf }), ...(keyOf === undefined ? {} : { keyOf }), ...(inFlight === undefined ? {} : { inFlight }), ...(log === undefined ? {} : { log }) }, 'an address scheme')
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

  /** The page on each route is a page of its own, with ids of its own. */
  const keyFor = (route: FetchRoute, id: string): string => `${route}\n${id}`

  const bind = (provider: string, id: string, value: Bound): boolean => {
    const table = tableOf(provider)
    const key = keyFor(value.route, id)
    const held = table.get(key)
    // The same id for a second mount in the same space is the row's business. In another space the newer mount takes it over, so a read under the earlier space is `denied` and never reaches the newer one's
    // files: a row's page starts again with an empty table after a sleep, and hands out its ids again.
    if (held !== undefined && held.generation === value.generation && held.partition === value.partition) {
      if (held.scheme !== value.scheme) return false
      // Another row's mount under the same id is a collision only while both are of one scope: a scope's handle is new for each scope, and an integration that is added after its site ran it is read under its own row, so the id
      // of a scope that has ended is the next one's (a read of it under the earlier row is denied, since the mount is held to its row).
      if (held.row !== value.row && held.scope === value.scope) return false
      // Another scope of the row's own space: the one the id was made for has ended, and a read under its token is refused before it gets here.
      table.delete(key)
      const names = addressesOf(held.names, held.host === value.host && held.scope === value.scope, [...value.names][0] ?? '')
      table.set(key, held.scope !== value.scope ? { ...value, names } : { ...held, names, host: value.host })
      return true
    }
    table.delete(key)
    if (held === undefined && table.size >= MAX_BOUND_PROTOCOL_MOUNTS) table.delete(table.keys().next().value as string)
    table.set(key, value)
    return true
  }

  /** The mount `key` of `provider`, moved to the end of its table as the one read last. */
  const touch = (provider: string, key: string, held: Bound): void => {
    const table = tableOf(provider)
    table.delete(key)
    table.set(key, held)
  }

  const give = (space: string): void => {
    const left = (counted.get(space) ?? 1) - 1
    if (left > 0) counted.set(space, left)
    else counted.delete(space)
  }

  return {
    async answer (message, generation, line) {
      const key: CallKey = { partition: message.partition, route: message.route ?? 'direct' }
      const provider = providerOf(message.row, message.scheme, message.scope, key)
      if (provider === undefined) return { ok: false, code: 'denied' }
      const { call: asked, scheme } = message
      let args: readonly unknown[]
      let hostAsked: InternalCallOptions['hostAsked']
      /** Whether the mount a read is for was made for a row with a server of another integration's. */
      let readsServer = false
      /** The start of the host that answers, said by a provider that runs as one. */
      let answeredBy: object | undefined
      /** The mount a read is for, once it is found. */
      let reading: Bound | undefined
      /** The space a mount is made in, for the table of what the browser still holds. */
      let mountedIn = message.partition
      if (asked.fn === 'canonical') {
        args = [scheme, asked.name]
      } else if (asked.fn === 'mount') {
        if (asked.partition !== message.partition) return { ok: false, code: 'denied' }
        // A page's space is the browser's stamp of its origin, with the generation a Delete raised; the host's key is only how this mount is held to the space it was made in. A mount the check refuses never reaches the row.
        const stamp = checkMount({ ...(message.origin === undefined ? {} : { origin: message.origin }), ...(message.route === undefined ? {} : { route: message.route }), partition: message.partition, unspaced: message.unspaced === true })
        if (!stamp.ok) return { ok: false, code: stamp.code }
        const { space, site } = stamp
        mountedIn = space
        const record = stamp.keeps ? handRecorder(handed, provider, space, site) : undefined
        hostAsked = async (route, host) => { answeredBy = host; await record?.(route) }
        args = [scheme, asked.name, space]
      } else {
        const held = bound.get(provider)?.get(keyFor(message.route ?? 'direct', asked.mountId))
        if (held === undefined || held.generation !== generation || held.partition !== message.partition || held.scheme !== scheme || held.row !== message.row || held.scope !== message.scope || held.route !== (message.route ?? 'direct') || !held.names.has(asked.name)) return { ok: false, code: 'denied' }
        touch(provider, keyFor(held.route, asked.mountId), held)
        reading = held
        hostAsked = (_route, host) => { answeredBy = host }
        readsServer = held.server
        args = [asked.mountId, asked.path, asked.query, asked.offset, asked.length, ...(asked.form === undefined ? [] : [asked.form])]
      }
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
        // The two calls that name an address serve a row. A read of a mount carries the row only when the row has a server of another integration's: the fetch of that server lasts as long as the call that carries it,
        // so a read has its own, made for its route and its signal, and the mount's ends with the mount's call. A read of any other row serves the mount a call of one made and is told no row.
        // A row another integration brought is told its server's way for this call's route (`CallRow.endpoint`): it stays in this process, and the integration's channel carries the document only the server's name and origin.
        const served = asked.fn === 'read' && !readsServer ? undefined : rowOf?.(message.row, scheme, key, { ...(message.route === undefined ? {} : { route: message.route }), signal: controller.signal })
        const row = asked.fn === 'read' && served?.endpoint === undefined ? undefined : served
        // A call on a route is given the time the host waits for it, which the route's pace stretched (`deadlineMs`, at most the longest a call may take); a direct call keeps the function's own deadline.
        const value = await call('internal:verifier', PROTOCOL_CODE, asked.fn, args, { onBehalfOf: message.onBehalfOf, provider, signal: controller.signal, onWork: (ended) => { working.push(ended) }, ...(progress === undefined ? {} : { progress }), ...(row === undefined ? {} : { row }), ...(message.route === undefined ? {} : { tunnel: message.route, deadlineMs: message.deadlineMs }), ...(hostAsked === undefined ? {} : { hostAsked }) })
        if (asked.fn === 'mount') {
          const mountId = typeof value === 'object' && value !== null ? (value as { mountId?: unknown }).mountId : undefined
          // A mount that answers with a problem minted no id, so there is nothing to bind.
          if (mountId !== undefined && mountId !== null && (typeof mountId !== 'string' || !bind(provider, mountId, { generation, row: message.row, server: row?.endpoint !== undefined, names: new Set([asked.name]), space: mountedIn, partition: message.partition, scheme, scope: message.scope, route: message.route ?? 'direct', host: answeredBy }))) return { ok: false, code: 'invalid' }
        }
        return { ok: true, value }
      } catch (error) {
        // A read that failed on a host started since the mount (asleep for memory, ended by a moved tunnel, crashed) is one of a mount nobody holds: the verifier host mounts again.
        if (asked.fn === 'read' && reading?.host !== undefined && answeredBy !== undefined && answeredBy !== reading.host) {
          const table = bound.get(provider)
          const key = keyFor(reading.route, asked.mountId)
          if (table?.get(key) === reading) table.delete(key)
          return { ok: false, code: 'denied' }
        }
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
    retired (spaces) {
      const gone = new Set(spaces)
      for (const table of bound.values()) for (const [id, held] of table) if (gone.has(held.space)) table.delete(id)
    },
    forget () {
      for (const controller of open.values()) controller.abort()
      open.clear()
      bound.clear()
    }
  }
}
