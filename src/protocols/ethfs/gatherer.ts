// The EthFS DataGatherer: from a record that names a File to a mounted one-file site, read through the Ethereum nodes the person
// chose, in their order. Every chunk is held against the address that names it before any byte is used, so a node can withhold
// the file but cannot change it.

import type { DataGatherer, DdocReport, GatherRange, GatheredFile, MountedSite } from '../resolution/providers.js'
import { pathSegments } from '../resolution/path-segments.js'
import { firstStep } from '../resolution/pointer-chain.js'
import { mostSpecificFailure, ResolutionError } from '../resolution/records.js'
import type { NameRecord, ResolutionFailure } from '../resolution/records.js'
import { deadlineSignal, unlessAborted } from '../resolution/timing.js'
import { subDeadlineMs } from '../resolution/walk.js'
import { NodeReading, nodeNamed, servedLine } from './lines.js'
import type { Served } from './lines.js'
import { type EthfsNode, type EthfsNodes, latestBlockTag, readerOver } from './node-reader.js'
import { DATA_OFFSET } from './file.js'
import { type EthfsLimits, withLimits } from './limits.js'
import { readEthfsFile } from './read.js'
import { EthfsRefused } from './refused.js'
import { contentTypeOfFile, fileOfStored } from './stored.js'

export interface EthfsGathererOptions {
  /** The Ethereum nodes that may answer, in the person's order. */
  readonly ethNet: EthfsNodes
  /** How long one mount may take in all, read at each mount: every node but the last gets a share of what is left. Default: 45 s. */
  readonly budgetMs?: () => number
  readonly limits?: Partial<EthfsLimits>
  /** The clock the pace of the lines a watched load shows follows. Default: the system's. */
  readonly now?: () => number
  /** A line for the report log; no line names a file. */
  readonly log?: (line: string) => void
}

const MOUNT_BUDGET_MS = 45_000

/** A node that did not answer passes the read to the next. */
const PASSES_TO_NEXT: ReadonlySet<ResolutionFailure> = new Set<ResolutionFailure>(['unavailable', 'not-synced'])

/** The first record of `records` that names an EthFS file, and the pointer it names. */
function ethfsRecord (records: readonly NameRecord[]): { readonly record: NameRecord, readonly pointer: string } | undefined {
  for (const record of records) if (record.pointer.kind === 'ethfs') return { record, pointer: record.pointer.pointer }
  return undefined
}

/** What a refusal of the library means to the load. A node's bad answer is the node's fault; a file this build does not read is not. */
function failureOfRefusal (refusal: EthfsRefused, proven: boolean): ResolutionError {
  // A node that proves its answers cannot have altered them, so bytes that fail the file's own check mean the file is not stored the way EthFS writes one.
  if (proven && (refusal.reason === 'mismatch' || refusal.reason === 'out-of-bounds')) {
    return new ResolutionError('unsupported', `this EthFS file is not stored the way EthFS writes one: ${refusal.message}`)
  }
  switch (refusal.reason) {
    case 'mismatch': case 'bad-answer': case 'out-of-bounds':
      return new ResolutionError('unverifiable', `an Ethereum node sent bytes that are not the file's own (${refusal.message}), so none were used`, true)
    case 'not-found':
      return new ResolutionError('not-found', refusal.message)
    case 'not-a-file':
      return new ResolutionError('not-found', 'no EthFS file is stored at that address')
    case 'unverifiable':
      return new ResolutionError('unverifiable', `this Ethereum node does not prove its answers and the file has a part no address commits to: ${refusal.message}`)
    default:
      return new ResolutionError('unsupported', `this build cannot read that EthFS file: ${refusal.message}`)
  }
}

function failureOf (error: unknown, proven: boolean): ResolutionError {
  if (error instanceof ResolutionError) return error
  if (error instanceof EthfsRefused) return failureOfRefusal(error, proven)
  return new ResolutionError('unavailable', error instanceof Error ? error.message : String(error))
}

/** Whether a failure of `entry` ends the read: an answer about the file from a node that proves its answers, and a file this build cannot read, whatever node reads it. */
function isFinal (failure: ResolutionError, entry: EthfsNode): boolean {
  if (PASSES_TO_NEXT.has(failure.failure)) return false
  if (failure.failure === 'unsupported') return true
  // Bytes are held against their address, so another node can still serve what one got wrong; what a node that proves its answers says is the chain's.
  return entry.proven
}

function bodyOf (file: Uint8Array, range: GatherRange | undefined): AsyncIterable<Uint8Array> {
  const part = range === undefined ? file : file.subarray(range.start, range.end + 1)
  return (async function * () { if (part.length > 0) yield part })()
}

export function createEthfsGatherer (options: EthfsGathererOptions): DataGatherer {
  const limits = withLimits(options.limits)
  const log = options.log ?? (() => {})

  /** One read through one node, at the one block it has: the file, decoded. */
  async function readVia (entry: EthfsNode, pointer: string, signal: AbortSignal, deadlineAt: number, reading: NodeReading): Promise<Uint8Array> {
    const call = { signal, deadlineAt }
    const block = await latestBlockTag(entry.provider, call)
    const read = await readEthfsFile(reading.watching(readerOver(entry.provider, call)), { pointer }, { block, signal, limits, allowUnverifiable: entry.proven })
    return fileOfStored(read.bytes, limits.maxDecodedBytes)
  }

  return {
    id: 'ethfs',
    supports: (records) => ethfsRecord(records) !== undefined,
    async mount (name, records, signal = new AbortController().signal, _partition, hints): Promise<MountedSite> {
      const named = ethfsRecord(records)
      if (named === undefined) throw new ResolutionError('unsupported', `no record of ${name} names an EthFS file`)
      const { record, pointer } = named
      const nodes = options.ethNet({ host: name })
      if (nodes.length === 0) throw new ResolutionError('unavailable', 'no Ethereum node is set to answer')
      const deadlineAt = Date.now() + (options.budgetMs?.() ?? MOUNT_BUDGET_MS)
      const report = hints?.report
      const failures: ResolutionError[] = []
      let file: Uint8Array | undefined
      let served: Served | undefined
      let passed: string | undefined
      for (const [index, entry] of nodes.entries()) {
        signal.throwIfAborted()
        // The last node has what is left of the time; one before it has a share, so a node that never answers leaves the next some.
        const left = nodes.length - index
        const share = left <= 1 ? undefined : subDeadlineMs(deadlineAt - Date.now(), left)
        const limited = share === undefined ? undefined : deadlineSignal(signal, share)
        const reading = new NodeReading(nodeNamed(entry.name), report, options.now, pointer.toLowerCase(), limits.maxChunkBytes + DATA_OFFSET)
        report?.(passed === undefined ? `Asking ${reading.source} for the file` : `Asking ${reading.source} for the file; ${passed} could not serve it`)
        try {
          const work = readVia(entry, pointer, limited?.signal ?? signal, share === undefined ? deadlineAt : Date.now() + share, reading)
          file = await (limited === undefined ? work : unlessAborted(work, limited.timeout))
          served = reading.finish()
          break
        } catch (error) {
          reading.abandon()
          signal.throwIfAborted()
          const timedOut = limited?.timeout.aborted === true && !signal.aborted
          const failure = timedOut ? new ResolutionError('unavailable', `${entry.name} did not answer within ${String(Math.round((share ?? 0) / 100) / 10)} s`) : failureOf(error, entry.proven)
          if (isFinal(failure, entry)) throw failure
          log(`ethfs: ${entry.name} could not serve a file (${failure.failure}); asking the next Ethereum node`)
          failures.push(failure)
          passed = reading.source
        } finally {
          limited?.dispose()
        }
      }
      if (file === undefined) {
        const kind = mostSpecificFailure(failures.map((failure) => failure.failure))
        throw failures.find((failure) => failure.failure === kind) ?? failures[0] ?? new ResolutionError('unavailable', 'no Ethereum node answered')
      }
      const held = file
      const readFrom = served
      const contentType = contentTypeOfFile(held)
      return {
        gatherer: 'ethfs',
        root: { identity: `ethfs:${pointer.slice(2)}` },
        pointers: [firstStep(name, record)],
        async open (path, range, _openSignal, openReport): Promise<GatheredFile> {
          const segments = pathSegments(path)
          if (segments === undefined || segments.length > 0) throw new ResolutionError('not-found', `${path} is not in this site: an EthFS address is one file`)
          // The file was read and checked when the site was mounted, so the document's read is that count, said once.
          if (readFrom !== undefined) openReport?.(servedLine(readFrom), 1)
          return { servedPath: '/', size: held.length, ...(contentType !== undefined && { contentType }), body: bodyOf(held, range) }
        },
        ddoc (): DdocReport {
          return { status: 'met', refusals: [] }
        }
      }
    }
  }
}
