// Answers the verifier host's calls to the sources that run as pages. The host is the party being served and the page the party being
// asked, so this is where each call is held to what the person installed: the row must be an installed source for the record type
// asked, and a mount id belongs to the provider, host and profile space it was minted for (the source chooses the id, and a source
// that hands one id to two sites must not let one site's read reach the other's mount).

import type { Principal } from '../../broker/policy/principal.js'
import { GATHER_CODE, GATHER_FAILURES } from '../../protocols/verifier-host/protocol.js'
import type { CallProgressMessage, FetchRoute, FromHost, GatherFailure, ToHost } from '../../protocols/verifier-host/protocol.js'
import { OVERDUE } from '../../standards/call-context.js'
import type { InternalCallOptions } from '../standards/standard-router.js'
import { handRecorder } from './hand-recorder.js'
import type { SpaceHanded } from './hand-recorder.js'
import { addressesOf } from './mount-addresses.js'
import { createMountCheck } from './mount-check.js'
import type { MountCheckDeps } from './mount-check.js'

/** The most mounts remembered at once: a source that mints more than this without the host ever reading them is not read from afterwards. */
export const MAX_BOUND_MOUNTS = 2048

const FETCH_PARTY_PREFIX = 'fetch for '

type Message = Extract<FromHost, { type: 'gather-call' }>
export type GatherAnswer = { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: GatherFailure }
export type GatherReply = Extract<ToHost, { type: 'gather-reply' }>

/** What an installed source is, as the registry holds it now: the provider that answers for it and the record type it loads. */
export interface GatherSourceFacts {
  readonly provider: string
  readonly record: string
  /** `ask`: the person has not said yes for every use. A load of a name they said yes to once goes through it; a page's fetch never does. */
  readonly state: 'on' | 'ask'
}

/** `spaceOf`, `keyOf` and `log` are the mount check's (`mount-check.ts`); a `spaceOf` that throws because code storage is stopped serves the load under a fresh key made for it alone, handed to no sender. */
export interface GatherAnswererDeps extends MountCheckDeps {
  /** The standards' internal door (`StandardRouter.callInternal`). */
  readonly call: (principal: Principal, code: string, fn: string, args: readonly unknown[], options: InternalCallOptions) => Promise<unknown>
  /** The source behind a row of the load order, when the row is an installed source of a kind that runs as a page and the person has not turned it off; undefined for any other row. */
  readonly sourceOf: (row: string) => GatherSourceFacts | undefined
  /**
   * Told of each space a `mount` hands `provider`, with the site it counts for when it names one and the route of the host that answers the mount, so that host hears when the browser retires it (`hand-recorder.ts`).
   * A throw, or a rejection, refuses the mount: the sender cannot keep more for the site, so no space goes out that a Delete could not find.
   */
  readonly handed?: SpaceHanded
}

export interface GatherAnswerer {
  /** `generation` counts the hosts started: a mount of an earlier host is not read by a later one. `line` tells the host what the source says of the call, while it is open, when the host asked for it. */
  answer: (message: Message, generation: number, line?: (message: CallProgressMessage) => void) => Promise<GatherAnswer>
  /** The host no longer waits for the call `id`; `overdue` when it gave up on a source that stayed silent. */
  cancel: (id: number, overdue?: true) => void
  /** The host is gone: its calls are stopped and its mounts forgotten. */
  forget: () => void
}

interface Bound {
  readonly generation: number
  readonly partition: string
  /** The values the id was handed out for (`mount-addresses.ts`). */
  readonly values: ReadonlySet<string>
  /** The route the mount was stamped for: a read of it is answered on that route alone. */
  readonly route: FetchRoute
  /** The start of the source's host that answered the mount, when it says: one started afresh holds none of the mounts of the one before. */
  readonly host: object | undefined
}

const codeOf = (error: unknown): GatherFailure => {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return GATHER_FAILURES.find((known) => known === code) ?? 'unavailable'
}

export function createGatherAnswerer ({ call, sourceOf, spaceOf, keyOf, inFlight, log, handed }: GatherAnswererDeps): GatherAnswerer {
  const checkMount = createMountCheck({ ...(spaceOf === undefined ? {} : { spaceOf }), ...(keyOf === undefined ? {} : { keyOf }), ...(inFlight === undefined ? {} : { inFlight }), ...(log === undefined ? {} : { log }) }, 'a source')
  const open = new Map<number, AbortController>()
  const bound = new Map<string, Bound>()

  /**
   * The newer mount of an id takes it over, so a read under the earlier space is `denied` and never reaches the newer one's files. A source's page starts again with an empty table after a sleep, and hands
   * out its ids again.
   */
  const bind = (key: string, value: Bound): void => {
    const held = bound.get(key)
    if (held === undefined && bound.size >= MAX_BOUND_MOUNTS) bound.delete(bound.keys().next().value as string)
    const sameStart = held !== undefined && held.generation === value.generation && held.partition === value.partition && held.route === value.route && held.host === value.host
    bound.set(key, { ...value, values: addressesOf(held?.values, sameStart, [...value.values][0] ?? '') })
  }

  /** The page on each route is a page of its own, with ids of its own. */
  const keyFor = (provider: string, route: FetchRoute | undefined, mountId: unknown): string => `${provider}\n${route ?? 'direct'}\n${String(mountId)}`

  return {
    async answer (message, generation, line) {
      const source = sourceOf(message.row)
      if (source === undefined) return { ok: false, code: 'denied' }
      // The host holds a page's fetch to the same rule; main does not take its word for it.
      if (message.onBehalfOf.startsWith(FETCH_PARTY_PREFIX) && source.state !== 'on') return { ok: false, code: 'denied' }
      const { call: asked } = message
      let args: readonly unknown[]
      let hostAsked: InternalCallOptions['hostAsked']
      /** The start of the host that answers, said by a provider that runs as one. */
      let answeredBy: object | undefined
      /** The mount a read is for, once it is found. */
      let reading: { readonly key: string, readonly held: Bound } | undefined
      if (asked.fn === 'mount') {
        if (asked.recordType !== source.record || asked.partition !== message.partition) return { ok: false, code: 'denied' }
        // A page's space is the browser's stamp of its origin, with the generation a Delete raised; the host's key is only how this mount is held to the space it was made in.
        const stamp = checkMount({ ...(message.origin === undefined ? {} : { origin: message.origin }), ...(message.route === undefined ? {} : { route: message.route }), partition: message.partition, unspaced: message.unspaced === true })
        if (!stamp.ok) return { ok: false, code: stamp.code }
        const { space, site } = stamp
        const record = stamp.keeps ? handRecorder(handed, source.provider, space, site) : undefined
        hostAsked = async (route, host) => { answeredBy = host; await record?.(route) }
        args = [asked.recordType, asked.value, space]
      } else {
        const held = bound.get(keyFor(source.provider, message.route, asked.mountId))
        if (held === undefined || held.generation !== generation || held.partition !== message.partition || held.route !== (message.route ?? 'direct') || (asked.fn === 'read' && !held.values.has(asked.value))) return { ok: false, code: 'denied' }
        hostAsked = (_route, host) => { answeredBy = host }
        if (asked.fn === 'read') reading = { key: keyFor(source.provider, message.route, asked.mountId), held }
        args = asked.fn === 'read' ? [asked.mountId, asked.path, asked.offset, asked.length] : [asked.mountId]
      }
      const controller = new AbortController()
      open.set(message.id, controller)
      // Only while the call is open: a line that comes after the reply, or after the host stopped waiting, is not told.
      const progress = message.progress === true && line !== undefined
        ? (detail: string, fraction?: number): void => { if (open.get(message.id) === controller) line({ type: 'call-progress', kind: 'gather', id: message.id, detail, ...(fraction === undefined ? {} : { fraction }) }) }
        : undefined
      try {
        // A call on a route is given the time the host waits for it, which the route's pace stretched (`deadlineMs`, at most the longest a call may take), and so is one whose lines the
        // host follows, which the host itself ends when they stop; any other direct call keeps the function's own deadline.
        const value = await call('internal:verifier', GATHER_CODE, asked.fn, args, { onBehalfOf: message.onBehalfOf, provider: source.provider, signal: controller.signal, ...(progress === undefined ? {} : { progress }), ...(hostAsked === undefined ? {} : { hostAsked }), ...(message.route === undefined ? {} : { tunnel: message.route }), ...(message.route === undefined && message.progress !== true ? {} : { deadlineMs: message.deadlineMs }) })
        if (asked.fn === 'mount') {
          const mountId = typeof value === 'object' && value !== null ? (value as { mountId?: unknown }).mountId : undefined
          if (typeof mountId !== 'string') return { ok: false, code: 'invalid' }
          bind(keyFor(source.provider, message.route, mountId), { generation, partition: message.partition, route: message.route ?? 'direct', host: answeredBy, values: new Set([asked.value]) })
        }
        return { ok: true, value }
      } catch (error) {
        // A read that failed on a host started since the mount (asleep for memory, ended by a moved tunnel, crashed) is one of a mount nobody holds: the verifier host mounts again.
        if (reading?.held.host !== undefined && answeredBy !== undefined && answeredBy !== reading.held.host) {
          if (bound.get(reading.key) === reading.held) bound.delete(reading.key)
          return { ok: false, code: 'denied' }
        }
        return { ok: false, code: codeOf(error) }
      } finally {
        open.delete(message.id)
      }
    },
    cancel (id, overdue) {
      open.get(id)?.abort(overdue === true ? OVERDUE : undefined)
    },
    forget () {
      for (const controller of open.values()) controller.abort()
      open.clear()
      bound.clear()
    }
  }
}
