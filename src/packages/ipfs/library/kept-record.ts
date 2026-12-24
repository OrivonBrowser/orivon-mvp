// The newest signed record this device saw of an IPNS name, for the lookup nobody answers: a site opened before opens again with the network gone. The record says itself how long it holds, so one is
// taken only while its signature checks, its own end has not passed and no newer sequence was seen; nothing is trusted that the lookup would not have taken from a source.
import { multihashToIPNSRoutingKey, unmarshalIPNSRecord } from 'ipns'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { ResolutionError, SourceNotRunning } from '../../../protocols/resolution/records.js'
import type { StepReport } from '../../../protocols/resolution/progress.js'
import { IPNS_SETTLE_GRACE_MS, IpnsLookupFailed, checkIpnsRecord } from './ipns.js'
import type { VerifiedIpnsRecord } from './ipns.js'

/** Where the records are kept between runs, by the name of their key. */
export interface RecordKeeper {
  readonly kept: (key: string) => Uint8Array | undefined
  readonly keep: (record: Pick<VerifiedIpnsRecord, 'key' | 'bytes'>) => void
  /** Drops every record: the names a person read are not kept past a Clear. Throws when storage kept them. */
  readonly clear: () => void
}

export interface KeptRecords {
  readonly keeper: RecordKeeper
  /** Whether the computer says it has no network. False when it cannot tell: a connection that leads nowhere is found out by the lookup. */
  readonly offline: () => boolean
}

/** One lookup of `key`, and what it is judged by. */
export interface KeptLookup {
  readonly key: string
  /** Asks the sources once, until `signal`. */
  readonly once: (signal: AbortSignal) => Promise<VerifiedIpnsRecord>
  /** Asks as often as the sources deserve: what a name with nothing kept gets while there is a network. */
  readonly patiently: () => Promise<VerifiedIpnsRecord>
  /** The newest sequence seen of the key. */
  readonly highest: bigint | undefined
  readonly now: () => number
  /** `ms`, stretched as the route the requests travel needs. */
  readonly wait: (ms: number) => number
  /** The wait for one record from one source. */
  readonly recordMs: number
  readonly report: StepReport | undefined
  readonly signal: AbortSignal
}

type Kept = { readonly record: VerifiedIpnsRecord } | { readonly endedAt: number }

const isEnded = (kept: Kept | undefined): kept is { readonly endedAt: number } => kept !== undefined && 'endedAt' in kept

/** The record kept of the key, checked again: what storage holds is no more trusted than what a source sends. Undefined for none, one that does not check and one older than a sequence seen. */
async function keptOf ({ key, highest, now }: KeptLookup, keeper: RecordKeeper): Promise<Kept | undefined> {
  const bytes = keeper.kept(key)
  if (bytes === undefined) return undefined
  try {
    const multihash = CID.parse(key, base36).multihash
    const routingKey = multihashToIPNSRoutingKey(multihash as typeof multihash & { code: 0x00 | 0x12 })
    const { sequence, value, validity } = unmarshalIPNSRecord(bytes)
    if (highest !== undefined && sequence < highest) return undefined
    const validUntil = Date.parse(validity)
    try {
      await checkIpnsRecord(routingKey, bytes, now)
    } catch (error) {
      if ((error as { name?: unknown }).name === 'RecordExpiredError') return { endedAt: validUntil }
      throw error
    }
    return { record: { key, sequence, value, bytes, validUntil } }
  } catch {
    return undefined
  }
}

/** A failure a kept record stands in for: nobody answered, or what was offered is older than what was seen. A source that lied is told to the person, and one that is not running holds no block either. */
const nobodyKnew = (error: unknown): error is ResolutionError =>
  error instanceof ResolutionError && !(error instanceof SourceNotRunning) && (error.failure === 'unavailable' || (error instanceof IpnsLookupFailed && error.older))

const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10)

/** Why nothing opens, in words short enough for the page (`row.ts` cuts them at the contract's length); undefined leaves the lookup's own. */
function whyNothing (offline: boolean, endedAt: number | undefined): string | undefined {
  if (endedAt !== undefined) return offline ? `This computer is offline, and the last record of this address ended on ${dayOf(endedAt)}.` : `The last record of this address ended on ${dayOf(endedAt)} and no newer one was found.`
  return offline ? 'This computer is offline, and no record of this address is kept on it.' : undefined
}

/**
 * The record of a lookup, or the one kept when nobody answers. The sources are always asked first, since the node on this computer may hold a newer record with no network at all: for as long as a lookup
 * waits for a second answer when the computer says it is offline, and for one source's wait otherwise, so what is kept never stands in for an answer that was only slow to a source's own limit.
 * The patient retries are only for a name nothing is known of: they outlast the time a load has.
 */
export async function recordOrKept (lookup: KeptLookup, { keeper, offline }: KeptRecords): Promise<VerifiedIpnsRecord> {
  const { signal } = lookup
  const kept = await keptOf(lookup, keeper)
  const off = offline()
  try {
    const found = kept === undefined && !off
      ? await lookup.patiently()
      : await lookup.once(kept === undefined || isEnded(kept) ? signal : AbortSignal.any([signal, AbortSignal.timeout(off ? lookup.wait(IPNS_SETTLE_GRACE_MS) : lookup.wait(lookup.recordMs))]))
    keeper.keep(found)
    return found
  } catch (error) {
    if (signal.aborted || !nobodyKnew(error)) throw error
    if (kept !== undefined && !isEnded(kept)) {
      lookup.report?.('Nobody answered with a newer record: opening the version last seen here')
      return kept.record
    }
    const page = whyNothing(off, isEnded(kept) ? kept.endedAt : error instanceof IpnsLookupFailed ? error.ended?.validUntil : undefined)
    if (page !== undefined) error.plain = { page, log: error.plain?.log ?? error.message }
    throw error
  }
}
