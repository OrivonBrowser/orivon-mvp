// What a page's code asks Orivon's IPFS node to keep (`IPFS_0_1`'s add, pin, unpin and pins, and `IPFS_0_2`'s import of a CAR): bytes added to the node, a CID fetched and held, a folder imported,
// in the space of the site the call serves (`IntegrationCallContext.partition`) and nowhere else. This page trusts the node for storing and for nothing else: an added CID is read back from the node
// alone, through the verifying gatherer, and its bytes compared with what was sent before the CID is handed to anyone, an imported root is the one the CAR's own header names and is read back the same
// way, and a node that does not advertise `add`, `pin` or `car` in `x-orivon-node-features` answers `unavailable`. The node pins one DAG at a time for every space, so a space has one pin or import
// running or waiting (`PinTurns`).
import { readCapped } from '../../../protocols/gateways/gateways.js'
import { carRoot } from '../library/car-root.js'
import { PARTITION_HEADER } from './protocol.js'
import type { IpfsGatherer } from '../library/gatherer.js'
import { ipfsContentPointer } from '../library/pointers.js'
import { Slots } from '../../../protocols/resolution/slots.js'
import { CANNOT_KEEP_WORDS, NODE_BUSY_WORDS, NODE_DOWN_WORDS, NODE_FAULT_WORDS, NODE_FEATURES_HEADER, NOT_ON_NETWORK_WORDS, PORT_TAKEN_WORDS, SPACE_FULL_WORDS, lacksWords } from '../integration/keep-words.js'
import type { NodeFeature } from '../integration/keep-words.js'
import { MAX_ADD_BYTES, MAX_IMPORT_BYTES, MAX_PINS } from '../integration/keep-protocol.js'
import type { IpfsImport, IpfsPin } from '../integration/keep-protocol.js'
import { clipMessage } from '../../../protocols/verifier-host/protocol.js'
import type { CodeFailure, CodeReply } from '../../../protocols/verifier-host/protocol.js'
import { SPACE, canonicalCid, codeFailure, readSiteFile } from './read.js'

/** The most a node's answer to a keep request is read to. */
const MAX_ANSWER_BYTES = 1024 * 1024
const KEEP_DEADLINE_MS = 120_000

/**
 * The node pins one DAG at a time for every space and answers 429 to a second, so a site that loops pins of content nobody serves would keep the others' pins from ever reaching it. A space has one pin running or waiting, and spaces are served in the order they asked.
 * A space is also held (`hold`) by whatever reads the blocks its pins keep, so that no pin of it is let go of while they are read.
 */
export class PinTurns {
  private readonly slot = new Slots(1)
  private readonly queued = new Set<string>()
  /** For each space held, the end of the last hold asked for it: what the next waits for. */
  private readonly holds = new Map<string, Promise<void>>()

  /** The result of `pin`, run in `space`'s turn; undefined when the space already has a pin running or waiting. Gives up its place in the queue when `signal` aborts. */
  async run (space: string, pin: () => Promise<Response>, signal: AbortSignal): Promise<Response | undefined> {
    if (this.queued.has(space)) return undefined
    this.queued.add(space)
    try {
      return await this.slot.run(pin, signal)
    } finally {
      this.queued.delete(space)
    }
  }

  /** The result of `work`, run once every earlier hold of `space` has ended and holding the space until it ends: a pin let go of (`pin` with `unpin`) waits for it, as it waits for the holds asked before it. */
  async hold<T> (space: string, work: () => Promise<T>): Promise<T> {
    const before = this.holds.get(space) ?? Promise.resolve()
    const mine = before.then(work)
    const end = mine.then(() => undefined, () => undefined)
    this.holds.set(space, end)
    try {
      return await mine
    } finally {
      if (this.holds.get(space) === end) this.holds.delete(space)
    }
  }
}

export type Send = (url: string, init: RequestInit) => Promise<Response>

export interface KeepDeps {
  /** The true time as far as it is known, which a signed record's end is judged by; this computer's when absent. */
  readonly now?: () => number
  /** The node's endpoint, `http://localhost:<port>`. */
  readonly endpoint: string
  /** Reaches the node's endpoint and nothing else: the page's `fetch`, which the browser holds to the pattern the declaration lists. */
  readonly send: Send
  /** The node's row alone, which the read-back after an add is made through: a gatherer with the node's endpoint and no gateway, so no public source can vouch for an added CID. */
  readonly readBack: Pick<IpfsGatherer, 'mount'>
  /** Told each time the node passed its health check and has the features asked for: what waited for the node may be tried again. */
  readonly readied?: () => void
  /**
   * Told the space of each add, pin and import before it is sent, so the page can let go of what the node keeps there when the browser retires every space at once. False when the space could not be listed:
   * the call is then refused `unavailable` and the node is not asked to keep anything.
   */
  readonly kept?: (space: string) => Promise<boolean>
  /** Whether the node that runs has no store (`store-recovery.ts`): what it were asked to keep would be gone with the run, so nothing is, and what it kept before is not let go of. */
  readonly storeless?: () => boolean
  /** Whether another program has the node's port, so what answers at the endpoint is not this page's node. */
  readonly portTaken?: () => boolean
}

/** What a node does with its store: refused as a fault of this computer, before anything is sent, while it has none. A node with none announces and names nothing by itself. */
const NEEDS_STORE: ReadonlySet<NodeFeature> = new Set<NodeFeature>(['add', 'pin', 'car'])

/** What any node may be asked, since its answer is only a hint or is checked: everything else is kept, announced or named by the node, which has to be this page's own. */
const ASKED_OF_ANY_NODE: ReadonlySet<NodeFeature> = new Set<NodeFeature>(['providers', 'ipns-not-found-checked'])

export const fail = (failure: CodeFailure, reason: string): CodeReply<never> => ({ ok: false, failure, reason: clipMessage(reason) })

/** `fail` for a refusal made before anything was sent to the node, so that nothing was kept for the call: the page ends a write with such a reply `unsent` (`unsentOf`), which the asker is told as `unavailable` in the page's words, and no other provider is handed it. */
export const failUnsent = (failure: CodeFailure, reason: string): CodeReply<never> => Object.assign(fail(failure, reason), { unsent: true as const })

/** Whether `reply` is a refusal made before anything was sent to the node (`failUnsent`). */
export const unsentOf = (reply: object): boolean => (reply as { readonly unsent?: unknown }).unsent === true

/** What a call is told when its space cannot be listed, so a clear could not let go of what the node would keep there. */
export const LIST_FULL_WORDS = 'the node page cannot keep another site\'s space in its list: the list is full or cannot be written, so nothing is kept for this site now'

/** The refusal of a keep whose space could not be listed, or undefined once it is. Asked before the node is. */
const unlisted = async (deps: KeepDeps, space: string): Promise<CodeReply<never> | undefined> => await deps.kept?.(space) === false ? failUnsent('unavailable', LIST_FULL_WORDS) : undefined

function sameBytes (a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let at = 0; at < a.length; at++) if (a[at] !== b[at]) return false
  return true
}

export interface Prepared {
  readonly endpoint: string
  readonly headers: Readonly<Record<string, string>>
  readonly signal: AbortSignal
  /** Every word the node advertised in `x-orivon-node-features`: what a caller that answers more of a node that can say more asks of it. */
  readonly advertised: readonly string[]
}

export interface PrepareOptions {
  /** The request is a question to the network and no site's: the node is sent no space, so it keeps nothing under one, and a call that names none is served. */
  readonly anonymous?: true
}

/** The time a request may take: what its caller was given, and never more than the page waits for the node. */
const deadlineOf = (asked: number | undefined): number => asked !== undefined && Number.isFinite(asked) && asked > 0 ? Math.min(asked, KEEP_DEADLINE_MS) : KEEP_DEADLINE_MS

/** The node, up and able to do every one of `features`, or the reply that says it is not. Every request made through the result ends when the time the caller was given passes or `cancelled` fires. */
export async function prepare (deps: KeepDeps, space: string | undefined, features: NodeFeature | readonly NodeFeature[], cancelled: AbortSignal | undefined, deadlineMs?: number, options: PrepareOptions = {}): Promise<Prepared | CodeReply<never>> {
  const anonymous = options.anonymous === true
  if (!(anonymous && space === undefined) && (space === undefined || !SPACE.test(space))) return failUnsent('refused', 'a node keeps content only in the space of the site that asks')
  if (deps.portTaken?.() === true && [features].flat().some((feature) => !ASKED_OF_ANY_NODE.has(feature))) return failUnsent('unavailable', PORT_TAKEN_WORDS)
  const timeout = AbortSignal.timeout(deadlineOf(deadlineMs))
  const signal = cancelled === undefined ? timeout : AbortSignal.any([cancelled, timeout])
  let advertised: readonly string[]
  try {
    // The connection wakes the node when it sleeps: the page takes the first connection it is given and runs the component for it.
    const health = await deps.send(`${deps.endpoint}/health`, { headers: {}, signal })
    await health.body?.cancel()
    // A node that is not well says so apart from one that is well and lacks a feature.
    if (!health.ok) return failUnsent('unavailable', `${NODE_DOWN_WORDS}: it answered ${String(health.status)} to its health check`)
    advertised = (health.headers.get(NODE_FEATURES_HEADER) ?? '').split(',').map((name) => name.trim())
    const missing = [features].flat().find((feature) => !advertised.includes(feature))
    // Asked after the health check, whose connection starts a node that sleeps: only then is it known what it runs over.
    if (deps.storeless?.() === true && [features].flat().some((feature) => NEEDS_STORE.has(feature))) return failUnsent('unavailable', NODE_FAULT_WORDS)
    if (missing !== undefined) return failUnsent('unavailable', lacksWords(missing))
    deps.readied?.()
  } catch (error) {
    const failed = codeFailure(error)
    // A node that would not start or answer is down, in words a page may be told; what it said stays after them. A call that was stopped or ran out of time says nothing of the node.
    return failUnsent(failed.failure, failed.failure === 'unavailable' && !signal.aborted ? `${NODE_DOWN_WORDS}: ${failed.reason}` : failed.reason)
  }
  return { endpoint: deps.endpoint, headers: anonymous || space === undefined ? {} : { [PARTITION_HEADER]: space }, signal, advertised }
}

export const isFailure = (value: Prepared | CodeReply<never>): value is CodeReply<never> => 'ok' in value

/** The pages in which the node says the space kept for every site together is used up, not one site's own cap: a pin over the budget, and an add whose file and pins would pass it. */
const SHARED_BUDGET_PAGE = /across all partitions|bytes of the store, over the budget/
/** Longer than any page the node sends for a status. */
const MAX_STATUS_PAGE_BYTES = 8 * 1024

/** What a node's status says about a request that did not succeed. A 507 is a limit of the one site unless its page says the shared budget is what ran out, which is nothing the site did alone. */
export async function statusFailure (response: Response, what: string): Promise<CodeReply<never>> {
  const { status } = response
  if (status === 507) {
    const page = await readCapped(response, MAX_STATUS_PAGE_BYTES).then((bytes) => new TextDecoder().decode(bytes), () => '')
    if (SHARED_BUDGET_PAGE.test(page)) return fail('unavailable', SPACE_FULL_WORDS)
    return fail('limit', `the node would not keep that: ${what} is over what it keeps for one site`)
  }
  await response.body?.cancel()
  if (status === 413) return fail('limit', `the node would not keep that: ${what} is over what it keeps for one site`)
  if (status === 404) return fail('not-found', `the node has no such ${what}`)
  return fail('unavailable', `the node answered ${String(status)} to ${what}`)
}

/** The node's answers to a pin that say what a site can act on, apart from the network lacking the content: its own fault (500), a pin already running (429), a block it cannot check or read (400). */
const PIN_STATUS_WORDS: ReadonlyMap<number, string> = new Map([[500, NODE_FAULT_WORDS], [429, NODE_BUSY_WORDS], [400, CANNOT_KEEP_WORDS]])

/**
 * What a node's status says about a pin that did not succeed: no block that landed in its stall window, or no provider at all (404), or a pin that ended for want of blocks or ran out of time (504), is content it could
 * not fetch, which a site can say. A 500 is the node's own store or an address it was given, a fault of this computer and not missing content, so it is told as that, and a 429 and a 400 each in words of their own.
 */
async function pinFailure (response: Response): Promise<CodeReply<never>> {
  const words = PIN_STATUS_WORDS.get(response.status)
  if (words !== undefined) {
    await response.body?.cancel()
    return fail('unavailable', words)
  }
  const failed = await statusFailure(response, 'the content')
  if (failed.failure === 'not-found') return fail('not-found', NOT_ON_NETWORK_WORDS)
  return response.status === 504 ? fail('unavailable', NOT_ON_NETWORK_WORDS) : failed
}

export async function jsonOf (response: Response): Promise<unknown> {
  return JSON.parse(new TextDecoder().decode(await readCapped(response, MAX_ANSWER_BYTES))) as unknown
}

export const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

function pinOf (value: unknown): IpfsPin | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { cid, blocks, bytes } = value as Record<string, unknown>
  const canonical = typeof cid === 'string' ? canonicalCid(cid) : undefined
  if (canonical === undefined || (blocks !== undefined && !isCount(blocks)) || (bytes !== undefined && !isCount(bytes))) return undefined
  return { cid: canonical, ...(blocks !== undefined && { blocks }), ...(bytes !== undefined && { bytes }) }
}

function importedOf (value: unknown): IpfsImport | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { cid, blocks, bytes } = value as Record<string, unknown>
  const canonical = typeof cid === 'string' ? canonicalCid(cid) : undefined
  return canonical === undefined || !isCount(blocks) || !isCount(bytes) ? undefined : { cid: canonical, blocks, bytes }
}

export interface Keeps {
  readonly add: (space: string, bytes: Uint8Array, cancelled?: AbortSignal) => Promise<CodeReply<{ cid: string }>>
  readonly importCar: (space: string, bytes: Uint8Array, cancelled?: AbortSignal) => Promise<CodeReply<{ imported: IpfsImport }>>
  readonly pin: (space: string, cid: string, unpin: boolean, cancelled?: AbortSignal, deadlineMs?: number) => Promise<CodeReply<{ pin: IpfsPin }>>
  readonly pins: (space: string, cancelled?: AbortSignal) => Promise<CodeReply<{ pins: readonly IpfsPin[] }>>
  /** `work`, run while no pin of `space` is let go of, and holding the space until it ends: what reads the blocks the space's pins keep. A pin let go of in the meantime waits, in this one book of turns. */
  readonly hold: <T>(space: string, work: () => Promise<T>) => Promise<T>
}

export function createKeeps (deps: KeepDeps): Keeps {
  // One for every space this page keeps for, so that no wiring can give each its own queue in front of the node's one pin slot.
  const pinTurns = new PinTurns()
  return {
    async add (space, bytes, cancelled) {
      if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX_ADD_BYTES) return fail('refused', `what is added is between 1 byte and ${String(MAX_ADD_BYTES)} bytes`)
      const ready = await prepare(deps, space, 'add', cancelled)
      if (isFailure(ready)) return ready
      const full = await unlisted(deps, space)
      if (full !== undefined) return full
      try {
        const response = await deps.send(`${ready.endpoint}/orivon/add`, { method: 'POST', headers: { ...ready.headers, 'content-type': 'application/octet-stream' }, body: new Uint8Array(bytes), signal: ready.signal })
        if (!response.ok) return await statusFailure(response, 'the content')
        const cid = canonicalCid(String((await jsonOf(response) as { cid?: unknown } | null)?.cid))
        if (cid === undefined) return fail('unverifiable', 'the node answered an add with something that is not a CID')
        // The node is trusted to store, not to name: read the bytes back from the node alone, through the path that checks every block, and compare.
        const mounted = await deps.readBack.mount(cid, [{ type: 'contenthash', pointer: ipfsContentPointer(cid), provenance: { via: 'address' } }], ready.signal, space)
        const back = await readSiteFile(mounted, undefined, MAX_ADD_BYTES, ready.signal)
        if (!back.ok) return back
        if (!sameBytes(back.bytes, bytes)) return fail('unverifiable', 'the CID the node returned names other bytes than were added')
        return { ok: true, cid }
      } catch (error) {
        return codeFailure(error)
      }
    },

    /** The CAR of a folder (at most `MAX_IMPORT_BYTES`) kept, pinned, in the caller's space. The node checks every block and that the blocks are the DAG under one root; this page checks that the root it answers is the CAR's own, and that the node serves it. */
    async importCar (space, bytes, cancelled) {
      if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX_IMPORT_BYTES) return fail('refused', `what is imported is between 1 byte and ${String(MAX_IMPORT_BYTES)} bytes`)
      const named = carRoot(bytes)
      if (!named.ok) return fail('refused', named.reason)
      const ready = await prepare(deps, space, 'car', cancelled)
      if (isFailure(ready)) return ready
      const full = await unlisted(deps, space)
      if (full !== undefined) return full
      try {
        const send = async (): Promise<Response> => await deps.send(`${ready.endpoint}/orivon/import`, { method: 'POST', headers: { ...ready.headers, 'content-type': 'application/vnd.ipld.car' }, body: new Uint8Array(bytes), signal: ready.signal })
        const response = await pinTurns.run(space, send, ready.signal)
        if (response === undefined) return fail('limit', 'this site already has a pin or an import running or waiting: the node keeps one thing at a time, and a site has one turn')
        // A 400 is the node saying the CAR is not a complete folder under its root: the page's to fix.
        if (response.status === 400) {
          await response.body?.cancel()
          return fail('refused', 'the node would not take that CAR')
        }
        if (!response.ok) return await statusFailure(response, 'the import')
        const imported = importedOf(await jsonOf(response))
        if (imported === undefined) return fail('unavailable', 'the node answered an import with something unexpected')
        if (imported.cid !== named.cid) return fail('unverifiable', 'the node kept other content than the CAR names')
        // The node is trusted to store, not to name: its root block is read back from the node alone, through the path that checks every block.
        const mounted = await deps.readBack.mount(imported.cid, [{ type: 'contenthash', pointer: ipfsContentPointer(imported.cid), provenance: { via: 'address' } }], ready.signal, space)
        const root = await mounted.open('/', undefined, ready.signal)
        await root.body[Symbol.asyncIterator]().return?.()
        return { ok: true, imported }
      } catch (error) {
        if (ready.signal.aborted) return fail('unavailable', 'the import was stopped, or did not finish in the time this call was given')
        return codeFailure(error)
      }
    },

    async pin (space, cidText, unpin, cancelled, deadlineMs) {
      const cid = canonicalCid(cidText)
      if (cid === undefined) return fail('refused', 'the CID is not a base32 CIDv1')
      const ready = await prepare(deps, space, 'pin', cancelled, deadlineMs)
      if (isFailure(ready)) return ready
      const full = unpin ? undefined : await unlisted(deps, space)
      if (full !== undefined) return full
      try {
        const send = async (): Promise<Response> => await deps.send(`${ready.endpoint}/orivon/pin/${cid}`, { method: unpin ? 'DELETE' : 'POST', headers: ready.headers, signal: ready.signal })
        // Only a pin takes the node's one pin slot; letting go of one does not wait for it, but waits for a read of the blocks of the space's pins that holds the space.
        const response = unpin ? await pinTurns.hold(space, send) : await pinTurns.run(space, send, ready.signal)
        if (response === undefined) return fail('limit', 'this site already has a pin running or waiting: the node pins one thing at a time, and a site has one turn')
        if (!response.ok) return unpin ? await statusFailure(response, 'the content') : await pinFailure(response)
        if (unpin) { await response.body?.cancel(); return { ok: true, pin: { cid } } }
        const pin = pinOf(await jsonOf(response))
        if (pin === undefined || pin.cid !== cid) return fail('unavailable', 'the node answered a pin with something unexpected')
        return { ok: true, pin }
      } catch (error) {
        if (ready.signal.aborted) return fail('unavailable', 'the pin was stopped, or did not finish in the time this call was given')
        return codeFailure(error)
      }
    },

    async pins (space, cancelled) {
      const ready = await prepare(deps, space, 'pin', cancelled)
      if (isFailure(ready)) return ready
      try {
        const response = await deps.send(`${ready.endpoint}/orivon/pins`, { method: 'GET', headers: ready.headers, signal: ready.signal })
        if (!response.ok) return await statusFailure(response, 'the list')
        const body = await jsonOf(response)
        const list = Array.isArray(body) ? body as unknown[] : (body as { pins?: unknown } | null)?.pins
        if (!Array.isArray(list)) return fail('unavailable', 'the node answered the list of pins with something unexpected')
        const pins = list.slice(0, MAX_PINS).map(pinOf)
        if (pins.some((pin) => pin === undefined)) return fail('unavailable', 'the node answered the list of pins with something unexpected')
        return { ok: true, pins: pins as IpfsPin[] }
      } catch (error) {
        return codeFailure(error)
      }
    },

    hold: async (space, work) => await pinTurns.hold(space, work)
  }
}
