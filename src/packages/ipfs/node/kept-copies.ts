// The copies of kept folders that the node's page makes for a site to open (`IPFS_0_2` and `IPFS_0_3`'s `previewOpen`), and the book that lets each go. A site opens a folder it keeps at an address of its own, `ipfskept://<name>`
// (`../integration/kept-address.ts`), which the package's protocol row serves from the node on this computer: the page reads the folder's blocks from the caller's own space, writes them as a CAR and imports the CAR into a space
// that only the copy's name reaches. Nothing is asked of anyone else: the root has to be one the caller pins, its blocks are read with no network and while no pin of that space is let go of (`Keeps.hold`), the copy is imported and never
// pinned by its content id, and what is copied is in no list of what the node announces. A copy is let go of, its pin removed and its line struck out of the page's durable list, when the site unpins its root, when its space is retired,
// when a clear deletes the store, when it is the oldest past the bounds below, and at the page's start; a copy whose let-go could not reach the node stays listed and is let go of when the node is next held or healthy (`retry`).
// The bounds are provisional: no measurement stands behind them.
import * as dagPb from '@ipld/dag-pb'
import { CID } from 'multiformats/cid'
import { carHeader, carOf } from '../../../protocols/ipfs/car-write.js'
import { DEFAULT_LIMITS } from '../../../protocols/ipfs/limits.js'
import { DAG_PB, inlineBlock } from '../../../protocols/ipfs/verify-block.js'
import type { CodeReply } from '../../../protocols/verifier-host/protocol.js'
import { MAX_IMPORT_BYTES } from '../integration/keep-protocol.js'
import { keptAddressOf, keptSpaceOf, newKeptName } from '../integration/kept-address.js'
import type { CopyEnding } from '../publish-report.js'
import { fail, failUnsent } from './keep.js'
import type { Keeps } from './keep.js'
import type { KeptSpaces } from './kept-spaces.js'
import type { NamedReads } from './named-reads.js'
import { SPACE, canonicalCid } from './read.js'

/** The name of the list of the copies' spaces in the page's durable storage. */
export const KEPT_COPIES = 'kept-copies'
/** The copies one site's folders may have at once, and every site's together: the oldest is let go of past either, and a site is never told it has too many. */
export const MAX_COPIES_PER_SPACE = 2
export const MAX_COPIES = 8
/** The most blocks a copy holds, and the most bytes of its CAR (`MAX_IMPORT_BYTES`): a folder past either is `limit` and nothing is imported. */
export const MAX_COPY_BLOCKS = 8192
/** How many blocks are read from the node at once, and how long a copy is given when the call names no time. */
const READ_AT_ONCE = 8
const COPY_WAIT_MS = 30_000
/** Rounds of listing and letting go of the pins of a copy's space: a copy has one root, so the second round finds none. */
const MAX_ROUNDS = 3

/** The refusal of a root the caller does not pin: the page counts it apart from a refusal of the request itself, and asks the node nothing but the caller's own pins to tell it. */
export const notKeptOf = (reply: object): boolean => (reply as { readonly notKept?: unknown }).notKept === true
const notKept = (): CodeReply<never> => Object.assign(fail('refused', 'the site keeps no such folder'), { notKept: true as const })

/** What the page tells the site: the address the copy opens at. */
export type MadeCopy = CodeReply<{ readonly address: string }>

export interface KeptCopies {
  /** The copy of the folder `cid` that `caller` pins, made in `caller`'s space and answered as its address; or why none was made. Nothing is made before the page's start has let go of what an earlier run listed. */
  readonly make: (caller: string, cid: string, cancelled?: AbortSignal, deadlineMs?: number) => Promise<MadeCopy>
  /** Told after `caller` let go of its pin of `cid`: the copies of it are let go of. */
  readonly unpinned: (caller: string, cid: string) => Promise<void>
  /** Told that the browser retired these spaces: the copies made from them are let go of, once a copy being made from one of them has reached the book. Never rejects. */
  readonly retired: (spaces: readonly string[]) => Promise<void>
  /** Told that a clear deleted the node's store: every copy is gone, and the list is written empty; a copy that was being made across the clear is let go of when it lands. True once it is committed. */
  readonly cleared: () => Promise<boolean>
  /** Lets go again of the copies listed that nothing holds, when the node may be able to be asked. Never rejects; two calls at once are one. */
  readonly retry: () => Promise<void>
  /** How many copies the page holds now. */
  readonly count: () => number
}

export interface KeptCopiesDeps {
  readonly keeps: Pick<Keeps, 'pins' | 'pin' | 'importCar' | 'hold'>
  /** The reader of one raw block of a space: the copy's blocks come from the caller's space through it, with no network. */
  readonly named: Pick<NamedReads, 'block'>
  /** The spaces of the copies, written down in the page's own durable storage before each is imported and struck out once the node has let go of it: what a start or a clear finds to let go of. */
  readonly lines: KeptSpaces
  /** The page's list of the spaces it asked the node to keep something in: a copy's space leaves it when the copy is let go of. */
  readonly kept?: Pick<KeptSpaces, 'release'>
  /** What the page's start waits for before it lets go of what an earlier run listed. */
  readonly after?: PromiseLike<unknown>
  /** Told each copy let go of, by the word of why. */
  readonly note?: (ending: CopyEnding) => void
  readonly log?: (line: string) => void
}

interface Copy {
  readonly space: string
  readonly caller: string
  readonly root: string
}

const varintLength = (value: number): number => {
  let length = 1
  for (let rest = value; rest >= 0x80; rest = Math.floor(rest / 0x80)) length++
  return length
}

type Walked = { readonly ok: true, readonly car: Uint8Array } | CodeReply<never>

export function createKeptCopies (deps: KeptCopiesDeps): KeptCopies {
  const { keeps, lines } = deps
  /** The copies made in this run, the oldest first. */
  const book = new Map<string, Copy>()
  /** The spaces of copies being made: listed, and not yet in the book. */
  const making = new Set<string>()
  /** The let-gos running, by the copy's space, so two reasons to let one go are one let-go. */
  const letting = new Map<string, Promise<boolean>>()
  let sweeping: Promise<void> | undefined
  /** How many clears the page has been told of: a copy made across one lands in the new store with no line, so it is let go of by the one that made it. */
  let clears = 0
  /** Whether the first sweep, which counts what an earlier run listed, has begun. */
  let begun = false

  /** Whether nothing of the copy in `space` is left in the node: its pins are let go of and its line struck out; false when the node could not be asked, which leaves the line for the next try. */
  function letGo (space: string): Promise<boolean> {
    const running = letting.get(space)
    if (running !== undefined) return running
    const run = (async (): Promise<boolean> => {
      try {
        for (let round = 0; ; round++) {
          const listed = await keeps.pins(space)
          // A space the node would never keep in holds nothing.
          if (!listed.ok) {
            if (listed.failure !== 'refused') return false
            break
          }
          if (listed.pins.length === 0) break
          if (round === MAX_ROUNDS) return false
          for (const { cid } of listed.pins) {
            const reply = await keeps.pin(space, cid, true)
            if (!reply.ok && reply.failure !== 'not-found') return false
          }
        }
        await lines.release([space])
        await deps.kept?.release([space])
        return true
      } catch {
        deps.log?.('[ipfs-node] a copy of a kept folder could not be let go of')
        return false
      } finally {
        letting.delete(space)
      }
    })()
    letting.set(space, run)
    return run
  }

  /** Takes the copy out of the book and lets it go: counted once, whichever reason came first. */
  async function end (copy: Copy, ending: CopyEnding): Promise<void> {
    if (book.get(copy.space) !== copy) return
    book.delete(copy.space)
    deps.note?.(ending)
    await letGo(copy.space)
  }

  /** Lets go of every space the list names that no copy of this run holds or is being made in: what an earlier run left, and what a let-go could not reach the node for. */
  async function sweep (): Promise<void> {
    const count = !begun
    begun = true
    for (const space of await lines.all()) {
      if (book.has(space) || making.has(space)) continue
      if (count) deps.note?.('restart')
      await letGo(space)
    }
  }

  const retry = async (): Promise<void> => {
    if (sweeping !== undefined) { await sweeping; return }
    sweeping = sweep().catch(() => { deps.log?.('[ipfs-node] the copies of kept folders could not be listed') }).finally(() => { sweeping = undefined })
    await sweeping
  }

  // The page's start: what an earlier run listed is let go of before any copy is made.
  const started: Promise<void> = Promise.resolve(deps.after).then(retry, retry)

  /** Whether `done` ended before `cancelled` did. */
  async function untilOrCancelled (done: Promise<unknown>, cancelled: AbortSignal | undefined): Promise<boolean> {
    if (cancelled === undefined) { await done; return true }
    if (cancelled.aborted) return false
    return await new Promise<boolean>((resolve) => {
      const stop = (): void => { resolve(false) }
      cancelled.addEventListener('abort', stop, { once: true })
      void done.then(() => { cancelled.removeEventListener('abort', stop); resolve(true) })
    })
  }

  /**
   * The CAR of the folder under `root`, every block read from `caller`'s space with no network, root first and each block after the one that links to it. A block the node cannot read is `unavailable`, a folder past the bounds is
   * `limit`. An identity block is carried by its link and read from nowhere.
   */
  async function walk (caller: string, root: string, cancelled: AbortSignal | undefined, endsAt: number): Promise<Walked> {
    const rootCid = CID.parse(root)
    const blocks: Array<readonly [CID, Uint8Array]> = []
    const seen = new Set<string>([rootCid.toV1().toString()])
    let bytes = carHeader([rootCid]).length
    let level: Array<{ readonly cid: CID, readonly depth: number }> = [{ cid: rootCid, depth: 0 }]
    while (level.length > 0) {
      const next: Array<{ readonly cid: CID, readonly depth: number }> = []
      for (let at = 0; at < level.length; at += READ_AT_ONCE) {
        const slice = level.slice(at, at + READ_AT_ONCE)
        const read = await Promise.all(slice.map(async ({ cid }): Promise<{ readonly ok: true, readonly bytes: Uint8Array, readonly inline: boolean } | CodeReply<never>> => {
          const inline = inlineBlock(cid)
          if (inline !== undefined) return { ok: true, bytes: inline, inline: true }
          const left = endsAt - Date.now()
          if (left <= 0 || cancelled?.aborted === true) return fail('unavailable', 'the copy did not finish in the time this call was given')
          const reply = await deps.named.block(caller, cid.toV1().toString(), false, cancelled, left)
          if (reply.ok) return { ok: true, bytes: reply.bytes, inline: false }
          // A block of a pinned folder that cannot be read is the node's to answer for, not the site's request.
          return reply.failure === 'limit' ? reply : fail('unavailable', 'a block of the folder could not be read')
        }))
        for (const [index, got] of read.entries()) {
          const { cid, depth } = slice[index] as { readonly cid: CID, readonly depth: number }
          if (!got.ok) return got
          if (!got.inline) {
            if (blocks.length >= MAX_COPY_BLOCKS) return fail('limit', `the folder holds more than ${String(MAX_COPY_BLOCKS)} blocks`)
            bytes += varintLength(cid.bytes.length + got.bytes.length) + cid.bytes.length + got.bytes.length
            if (bytes > MAX_IMPORT_BYTES) return fail('limit', `the folder is over the ${String(MAX_IMPORT_BYTES)} bytes a copy holds`)
            blocks.push([cid, got.bytes])
          }
          if (cid.code !== DAG_PB) continue
          let links: Array<{ readonly Hash: CID }>
          try {
            links = dagPb.decode(got.bytes).Links
          } catch {
            return fail('unavailable', 'a block of the folder is not a folder block')
          }
          if (links.length > DEFAULT_LIMITS.maxLinksPerNode) return fail('limit', 'a block of the folder links to more blocks than a read follows')
          if (links.length > 0 && depth + 1 > DEFAULT_LIMITS.maxDagDepth) return fail('limit', `the folder is deeper than ${String(DEFAULT_LIMITS.maxDagDepth)} levels`)
          for (const link of links) {
            const key = link.Hash.toV1().toString()
            if (seen.has(key)) continue
            seen.add(key)
            next.push({ cid: link.Hash, depth: depth + 1 })
          }
        }
      }
      level = next
    }
    return { ok: true, car: carOf([rootCid], blocks) }
  }

  /** The oldest copies past the bounds, with `newest` kept: the oldest of its site past the site's, then the oldest of all past the total. */
  function pastBounds (newest: Copy): Copy[] {
    const out: Copy[] = []
    const own = [...book.values()].filter((copy) => copy.caller === newest.caller)
    while (own.length > MAX_COPIES_PER_SPACE) out.push(own.shift() as Copy)
    const rest = [...book.values()].filter((copy) => !out.includes(copy))
    while (rest.length > MAX_COPIES && rest[0] !== newest) out.push(rest.shift() as Copy)
    return out
  }

  /** The copy made, with the book's entry for it, or why none was. */
  async function made (caller: string, root: string, cancelled: AbortSignal | undefined, endsAt: number): Promise<{ readonly reply: MadeCopy, readonly copy?: Copy }> {
    if (cancelled?.aborted === true) return { reply: fail('unavailable', 'the copy was stopped, or did not finish in the time this call was given') }
    // What the node is asked is the caller's own pins, and nothing else, to tell whether this is its folder.
    const clearsAtStart = clears
    const pins = await keeps.pins(caller, cancelled)
    if (!pins.ok) return { reply: pins }
    if (!pins.pins.some((pin) => pin.cid === root)) return { reply: notKept() }
    const walked = await walk(caller, root, cancelled, endsAt)
    if (!walked.ok) return { reply: walked }
    const name = newKeptName()
    const space = await keptSpaceOf(name)
    // The space is not let go of by a sweep while the copy is made in it, and is written down before the node is asked to keep anything in it, so a quit between the two loses no copy to let go of.
    making.add(space)
    try {
      if (!await lines.note(space)) return { reply: failUnsent('unavailable', 'the node page cannot list another copy: the list is full or cannot be written') }
      const left = Math.max(1, endsAt - Date.now())
      const signal = cancelled === undefined ? AbortSignal.timeout(left) : AbortSignal.any([cancelled, AbortSignal.timeout(left)])
      const imported = await keeps.importCar(space, walked.car, signal)
      if (!imported.ok || imported.imported.cid !== root) {
        await letGo(space)
        return { reply: imported.ok ? fail('unverifiable', 'the node kept other content than the folder') : imported }
      }
      // A clear that came while the copy was made emptied the store and its list: what landed in the new one has no line, and nothing else would let it go.
      if (clears !== clearsAtStart) {
        deps.note?.('cleared')
        await letGo(space)
        return { reply: fail('unavailable', 'the cache was cleared while the copy was made') }
      }
      const copy: Copy = { space, caller, root }
      book.set(space, copy)
      return { reply: { ok: true, address: keptAddressOf(name) }, copy }
    } finally {
      making.delete(space)
    }
  }

  return {
    async make (caller, cid, cancelled, deadlineMs) {
      const root = canonicalCid(cid)
      if (root === undefined) return fail('refused', 'the CID is not a base32 CIDv1')
      if (!SPACE.test(caller)) return fail('refused', 'a node keeps content only in the space of a site that asks')
      if (!await untilOrCancelled(started, cancelled)) return fail('unavailable', 'the copy was stopped, or did not finish in the time this call was given')
      const endsAt = Date.now() + (deadlineMs ?? COPY_WAIT_MS)
      // No pin of the caller's space is let go of while its blocks are read.
      const { reply, copy } = await keeps.hold(caller, async () => await made(caller, root, cancelled, endsAt))
      if (copy !== undefined) await Promise.all(pastBounds(copy).map(async (old) => { await end(old, 'evicted') }))
      return reply
    },

    unpinned: async (caller, cid) => {
      await Promise.all([...book.values()].filter((copy) => copy.caller === caller && copy.root === cid).map(async (copy) => { await end(copy, 'unpinned') }))
    },

    retired: async (spaces) => {
      // A copy made from one of these spaces joins the book inside that space's hold, and an unpin of its folder waits for the hold: wait for it too, so the copy is there to be let go of.
      await Promise.all(spaces.map(async (space) => { await keeps.hold(space, async () => {}) }))
      await Promise.all([...book.values()].filter((copy) => spaces.includes(copy.caller)).map(async (copy) => { await end(copy, 'retired') }))
    },

    cleared: async () => {
      clears++
      for (const copy of [...book.values()]) {
        book.delete(copy.space)
        deps.note?.('cleared')
      }
      return await lines.empty()
    },

    retry,
    count: () => book.size
  }
}
