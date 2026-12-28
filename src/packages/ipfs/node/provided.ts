// The functions the node's page provides for `IPFS_0_1`, `IPFS_0_2` and `IPFS_0_3`'s read and store groups (and, from `announce.ts`, the publish and address groups of the last two), over the reads (`read.ts`, `named-reads.ts`) and the keeps (`keep.ts`): the answers of the node's own provider, now an
// installed integration's. A call serves a site through `context.partition`, the stamp of the space the browser keeps for it: reads work without one (the node keeps nothing for them), the list of pins is empty
// (nothing is kept for no site, which is how the browser's own test of the node at install calls it), and every other keep needs one. What a function declines on purpose is `refusal`; what it cannot answer is `unavailable`, with words only when they are one of the closed set a site can act on (`keepWordsOf`),
// never a content id, a key, a name or a path. A bound the node keeps for a site (a file past the read limit, the pin turn, the site's own cap) is `limit`.
import type { IntegrationCallContext, IntegrationImplementation } from '../../../contracts/index.js'
import { carRoot } from '../library/car-root.js'
import { keepWordsOf } from '../integration/keep-words.js'
import { MAX_CODE_READ_BYTES } from '../../../protocols/verifier-host/protocol.js'
import type { CodeFailure } from '../../../protocols/verifier-host/protocol.js'
import type { PublishOutcome, ReadGroup } from '../publish-report.js'
import { IMPORT_CHUNK_BYTES, ImportBook } from './imports.js'
import type { Announced } from './announce.js'
import { unsentOf } from './keep.js'
import type { Keeps } from './keep.js'
import { notKeptOf } from './kept-copies.js'
import type { KeptCopies } from './kept-copies.js'
import { NAMED_READS_IN_ALL } from './named-reads.js'
import type { NamedReads } from './named-reads.js'
import { MAX_MOUNTS, canonicalCid } from './read.js'
import type { Reads } from './read.js'
import type { PublishNotes } from './publish-notes.js'

export interface ProvidedDeps {
  readonly reads: Reads
  readonly keeps: Keeps
  readonly imports: ImportBook
  /** What `IPFS_0_3` reads beside a content id: the names that change, the node's blocks and the signed records. */
  readonly named: NamedReads
  /** The publish and address groups of `IPFS_0_2` and `IPFS_0_3` (`announce.ts`): the page answers them when it is given the way to. */
  readonly announced?: Announced
  /** The copies of kept folders a site opens (`IPFS_0_2` and `IPFS_0_3`'s `previewOpen`): without them the page answers no preview. */
  readonly copies?: Pick<KeptCopies, 'make' | 'unpinned'>
  /** Counts the reads of a block, of the providers of a content id and of the signed record of a name, each when it starts and when it ends, and the opening of copies, for the bug report. */
  readonly notes?: Pick<PublishNotes, 'noteRead'> & Partial<Pick<PublishNotes, 'note'>>
  /** `orivonIntegration.refusal`, `orivonIntegration.limit`, `orivonIntegration.unavailable` and `orivonIntegration.unsent`. */
  readonly refusal: (reason: string) => Error
  readonly limit: (reason: string) => Error
  readonly unavailable: (words: string) => Error
  readonly unsent: (words: string) => Error
}

/** The calls the page tells the browser it answers side by side: the file reads and the block and record reads that run at once for all sites together. Every other call shares these places. */
export const CALLS_AT_ONCE = MAX_MOUNTS + NAMED_READS_IN_ALL

/** What a lookup of providers is asked for when the page names neither: the time and the number of peers the standard's description says. */
const DEFAULT_PROVIDERS_MS = 8_000
const DEFAULT_PROVIDERS = 20

type Reply = { readonly ok: boolean, readonly failure?: CodeFailure, readonly reason?: string }
type Failed = { readonly ok: false, readonly failure: CodeFailure, readonly reason: string }

export interface Provided {
  readonly IPFS_0_1: IntegrationImplementation
  readonly IPFS_0_2: IntegrationImplementation
  readonly IPFS_0_3: IntegrationImplementation
}

/** The time left of the call, for a pin that must end with it; none when the function has no deadline. */
const msLeft = (context: IntegrationCallContext): number | undefined => Number.isFinite(context.deadlineAt) ? Math.max(1, context.deadlineAt - Date.now()) : undefined

/**
 * What a failed reply says to the asker. A refusal is the page's to fix and a limit is the site's own bound; any other failure leaves the next provider to try, the words of the closed set told when there are some.
 * A keep refused before anything was sent to the node (`unsentOf`: the node is down or lacks the feature, the space cannot be listed) is `unsent`, so a write ends `unavailable` in the page's words and no other provider is handed it,
 * and any other failure of a write that may have left stays `unavailable` here and is told `timeout` by the browser.
 */
function failureOf (deps: Pick<ProvidedDeps, 'refusal' | 'limit' | 'unavailable'> & Partial<Pick<ProvidedDeps, 'unsent'>>, reply: Failed, keep: boolean): never {
  if (reply.failure === 'refused') throw deps.refusal(reply.reason)
  if (reply.failure === 'limit') throw deps.limit(reply.reason)
  const words = keep ? keepWordsOf(reply.reason) : undefined
  throw keep && deps.unsent !== undefined && unsentOf(reply) ? deps.unsent(words ?? '') : deps.unavailable(words ?? '')
}

const space = (context: IntegrationCallContext): string | undefined => context.partition
const text = (value: unknown): string => typeof value === 'string' ? value : ''
const optional = (value: unknown): string | undefined => value === undefined ? undefined : text(value)

/** The read group's functions, over `reads`: the ones a page that only reads provides, and the node's page provides beside its keeps. */
export function createReadFunctions (deps: Pick<ProvidedDeps, 'reads' | 'refusal' | 'limit' | 'unavailable'>): IntegrationImplementation {
  return {
    get: async (context: IntegrationCallContext, cid: unknown, path?: unknown) => {
      const reply = await deps.reads.get(space(context), text(cid), optional(path), MAX_CODE_READ_BYTES, context.signal)
      return reply.ok ? reply.bytes : failureOf(deps, reply, false)
    },
    // A path is a file or a folder by its own source: nothing here reads a file to measure it. What a mount cannot say, this provider cannot answer, and the next provider in the person's order may.
    stat: async (context: IntegrationCallContext, cid: unknown, path?: unknown) => {
      if (canonicalCid(text(cid)) === undefined) throw deps.refusal('the CID is not a base32 CIDv1')
      const reply = await deps.reads.stat(space(context), text(cid), optional(path), context.signal)
      if (reply.ok) return { size: reply.size, kind: reply.kind }
      return reply.failure === 'refused' || reply.failure === 'limit' ? failureOf(deps, { ...reply, failure: 'unavailable' }, false) : failureOf(deps, reply, false)
    }
  }
}

export function createProvided (deps: ProvidedDeps): Provided {
  const fails = (reply: Failed, keep: boolean): never => failureOf(deps, reply, keep)
  const spaceOf = (context: IntegrationCallContext): string => {
    const named = space(context)
    if (named === undefined) throw deps.refusal('a node keeps content only in the space of a site that asks')
    return named
  }

  const read = createReadFunctions(deps)

  /** `ask`, counted as one read of `group`: started when it is asked, answered or failed by the closed word of its reply when it ends, and `other` when it threw. */
  const counted = async <T extends { readonly ok: boolean, readonly failure?: string }>(group: ReadGroup, ask: () => Promise<T>): Promise<T> => {
    deps.notes?.noteRead(group, 'started')
    let reply: T
    try {
      reply = await ask()
    } catch (error) {
      deps.notes?.noteRead(group, 'other')
      throw error
    }
    deps.notes?.noteRead(group, reply.ok ? 'answered' : reply.failure ?? 'other')
    return reply
  }

  const store: IntegrationImplementation = {
    add: async (context: IntegrationCallContext, bytes: unknown) => {
      const reply = await deps.keeps.add(spaceOf(context), bytes as Uint8Array, context.signal)
      return reply.ok ? { cid: reply.cid } : fails(reply, true)
    },
    pin: async (context: IntegrationCallContext, cid: unknown) => {
      const reply = await deps.keeps.pin(spaceOf(context), text(cid), false, context.signal, msLeft(context))
      return reply.ok ? { cid: reply.pin.cid, bytes: reply.pin.bytes ?? 0 } : fails(reply, true)
    },
    unpin: async (context: IntegrationCallContext, cid: unknown) => {
      const named = spaceOf(context)
      // The pin is what keeps an announced folder: one the node still announces is withdrawn (`unprovide`) before it is let go of, so a pin never goes while its root is still put to the network.
      if (await deps.announced?.announces(context, cid) === true) throw deps.refusal('the folder is still announced: withdraw it first')
      const reply = await deps.keeps.pin(named, text(cid), true, context.signal, msLeft(context))
      if (!reply.ok && reply.failure === 'not-found') return false
      if (!reply.ok) return fails(reply, true)
      // What was copied of the folder for a site to open goes with the pin.
      await deps.copies?.unpinned(named, reply.pin.cid)
      return true
    },
    pins: async (context: IntegrationCallContext) => {
      // A call that names no space is one the browser made, as its test of the node at install: nothing is kept for it, so nothing is listed.
      const named = space(context)
      if (named === undefined) return []
      const reply = await deps.keeps.pins(named, context.signal)
      return reply.ok ? reply.pins.map((pin) => pin.cid) : fails(reply, true)
    }
  }

  /** The three steps of a folder's import, kept by the caller's own space and the id it gave; the CAR goes to the node only when every declared byte is here and its header names one root. */
  const importing: IntegrationImplementation = {
    importBegin: (context: IntegrationCallContext, id: unknown, declared: unknown) => {
      deps.imports.begin(spaceOf(context), text(id), declared as number)
      return { chunkBytes: IMPORT_CHUNK_BYTES }
    },
    importChunk: (context: IntegrationCallContext, id: unknown, bytes: unknown) => ({ received: deps.imports.chunk(spaceOf(context), text(id), bytes as Uint8Array) }),
    importEnd: async (context: IntegrationCallContext, id: unknown) => {
      const caller = spaceOf(context)
      const car = deps.imports.end(caller, text(id))
      if (!carRoot(car).ok) {
        deps.imports.close(caller, text(id), { refused: 'the CAR does not decode' })
        throw deps.refusal('the CAR does not decode')
      }
      try {
        const reply = await deps.keeps.importCar(caller, car, context.signal)
        if (!reply.ok) {
          deps.imports.close(caller, text(id), { refused: `the node side answered ${reply.failure}` })
          return fails(reply, true)
        }
        deps.imports.close(caller, text(id), { kept: { bytes: reply.imported.bytes, blocks: reply.imported.blocks } })
        return { cid: reply.imported.cid, bytes: reply.imported.bytes }
      } catch (error) {
        deps.imports.close(caller, text(id), { refused: 'the node did not answer' })
        throw error
      }
    }
  }

  /** What the third version reads beside `get` and `stat`, each in the space of the site that asks: what a name points at now, a block, who provides a content id, and the signed record of a name. */
  const named: IntegrationImplementation = {
    nameGet: async (context: IntegrationCallContext, name: unknown, path?: unknown) => {
      const reply = await deps.named.nameGet(space(context), text(name), optional(path), MAX_CODE_READ_BYTES, context.signal)
      return reply.ok ? reply.bytes : failureOf(deps, reply, false)
    },
    resolve: async (context: IntegrationCallContext, name: unknown) => {
      const reply = await deps.named.resolve(space(context), text(name), context.signal)
      return reply.ok ? { cid: reply.cid, ...(reply.sequence !== undefined && { sequence: reply.sequence }) } : failureOf(deps, reply, false)
    },
    block: async (context: IntegrationCallContext, cid: unknown, options?: unknown) => {
      const network = (options as { readonly network?: boolean } | undefined)?.network === true
      const reply = await counted('block', async () => await deps.named.block(space(context), text(cid), network, context.signal, msLeft(context)))
      return reply.ok ? reply.bytes : failureOf(deps, reply, false)
    },
    providers: async (context: IntegrationCallContext, cid: unknown, options?: unknown) => {
      const asked = options as { readonly timeoutMs?: number, readonly max?: number } | undefined
      const reply = await counted('providers', async () => await deps.named.providers(space(context), text(cid), asked?.timeoutMs ?? DEFAULT_PROVIDERS_MS, asked?.max ?? DEFAULT_PROVIDERS, context.signal, msLeft(context)))
      return reply.ok ? { count: reply.providers.count, complete: reply.providers.complete, peers: [...reply.providers.peers] } : failureOf(deps, reply, false)
    },
    nameRecord: async (context: IntegrationCallContext, name: unknown) => {
      const reply = await counted('nameRecord', async () => await deps.named.nameRecord(space(context), text(name), context.signal, msLeft(context)))
      if (!reply.ok) return failureOf(deps, reply, false)
      const { answer } = reply
      if (answer.state === 'none') return { state: 'none' }
      if (answer.state === 'ended') return { state: 'ended', ...(answer.sequence !== undefined && { sequence: answer.sequence }), validUntil: answer.validUntil }
      return { state: 'found', record: answer.record, value: answer.value, ...(answer.sequence !== undefined && { sequence: answer.sequence }), validUntil: answer.validUntil }
    }
  }

  /** The copy of a folder the caller keeps, which the caller opens at the address answered: counted by how the call ended, never by the content id or the site. */
  const { copies } = deps
  const previewing: IntegrationImplementation = copies === undefined
    ? {}
    : {
        previewOpen: async (context: IntegrationCallContext, cid: unknown) => {
          const ended = (outcome: PublishOutcome): void => { deps.notes?.note?.('previews', outcome) }
          if (canonicalCid(text(cid)) === undefined) { ended('invalid'); throw deps.refusal('the CID is not a base32 CIDv1') }
          const caller = space(context)
          if (caller === undefined) { ended('invalid'); throw deps.refusal('a node keeps content only in the space of a site that asks') }
          let reply: Awaited<ReturnType<KeptCopies['make']>>
          try {
            reply = await copies.make(caller, text(cid), context.signal, msLeft(context))
          } catch (error) {
            ended('failed')
            throw error
          }
          if (reply.ok) { ended('ok'); return reply.address }
          ended(notKeptOf(reply) ? 'not-kept' : reply.failure === 'refused' ? 'invalid' : reply.failure === 'limit' || reply.failure === 'unavailable' ? reply.failure : 'failed')
          return fails(reply, true)
        }
      }

  return { IPFS_0_1: { ...read, ...store }, IPFS_0_2: { ...read, ...store, ...importing, ...previewing, ...deps.announced?.IPFS_0_2 }, IPFS_0_3: { ...read, ...store, ...importing, ...named, ...previewing, ...deps.announced?.IPFS_0_3 } }
}

export type { Reply }
