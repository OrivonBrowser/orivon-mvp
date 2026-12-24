// An IPNS record from a gateway, used only once its signature, its key and
// its validity have been checked, never when older than a record this
// install has already seen for the same key, and the highest sequence of
// those that arrive within a short grace of the first.

import { multihashToIPNSRoutingKey, unmarshalIPNSRecord } from 'ipns'
import { ipnsValidator } from 'ipns/validator'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { ResolutionError, SourceNotRunning } from '../../../protocols/resolution/records.js'
import type { ResolutionFailure } from '../../../protocols/resolution/records.js'
import type { Refusal } from '../../../protocols/resolution/providers.js'
import { sleepOrAbort } from '../../../protocols/resolution/timing.js'
import { GatewayFailure, TooLarge, askGateway, readCapped } from '../../../protocols/gateways/gateways.js'
import { StallClock } from '../../../protocols/gateways/stall.js'
import type { RoutePace } from '../../../protocols/route-pace.js'
import type { Fetch, GatewayPool } from '../../../protocols/gateways/gateways.js'
import type { IpfsLimits } from './limits.js'
import { racePass } from '../../../protocols/gateways/race.js'
import type { AttemptOutcome, PassResult } from '../../../protocols/gateways/race.js'

/** The IPNS spec's own ceiling. */
const MAX_RECORD_BYTES = 10 * 1024
/** Longest a lookup waits for a cooling gateway, well inside a mount's own deadline. */
const MAX_COOLDOWN_WAIT_MS = 5_000

/** How long a lookup stays open for a newer record once one has verified, on a direct connection (a slower route
 * stretches it, as it does the hedge delay). A source behind a cache can answer first with an old record that is still
 * validly signed, and a profile that has seen none has no sequence to refuse it by. Blocks need no such wait: a
 * block is its own hash, so every verified copy is the same. */
export const IPNS_SETTLE_GRACE_MS = 1_500

/** A record whose signature failed was forged or corrupted on the way; one that merely expired was not. */
const FORGED = new Set(['SignatureVerificationError', 'InvalidEmbeddedPublicKeyError'])
/** What the validator throws for a record whose signature checked and whose end has passed. */
const ENDED = 'RecordExpiredError'

export interface SequenceStore {
  highest: (key: string) => bigint | undefined
  record: (key: string, sequence: bigint) => void
  /** Drops every sequence remembered: the names a person read are not kept past a Clear. A store of one run only has nothing to drop. Throws when it could not drop what it kept in storage, which the next start reads again. */
  clear?: () => void
  /** Called with each record a lookup returns, checked: for a holder that wants the signed bytes (to keep the name findable) and not only the sequence. */
  seen?: (record: VerifiedIpnsRecord) => void
}

/**
 * A lookup that found no record that checks, with what its sources said of it beyond the words: the newest record any source sent that was signed by the key and has
 * ended (`ended`), whether all that was offered is older than a record seen before and nothing was forged (`older`), and the sources that answered 404 (`notFoundBy`, each as it is named in `IpnsSources`; a name service is never one). A caller that must tell "no
 * record" or "ended" from "nobody answered" reads these; any other takes it for the ResolutionError it is.
 */
export class IpnsLookupFailed extends ResolutionError {
  constructor (failure: ResolutionFailure, message: string, sourceFault: boolean, readonly ended: { readonly sequence: bigint, readonly validUntil: number } | undefined, readonly notFoundBy: readonly string[], readonly older: boolean) {
    super(failure, message, sourceFault)
  }
}

export interface VerifiedIpnsRecord {
  readonly key: string
  readonly sequence: bigint
  readonly value: string
  /** The record as its key signed it, which the checks above passed. */
  readonly bytes: Uint8Array
  /** When the record ends, in ms since the epoch. */
  readonly validUntil: number
}

/** A w3name-style service's answer: `/name/<key>` returns JSON whose
 * `record` is the signed record in base64. Read with a plain fetch, no
 * pool slot and no health tracking -- there is at most one per mount, and
 * a name service is not one of the gateways cooldowns are scheduled over. */
async function readNameServiceRecord (origin: string, key: string, fetch: Fetch, route: RoutePace, timeoutMs: number, signal: AbortSignal): Promise<Uint8Array> {
  const clock = new StallClock({ firstByteMs: route.firstWait(timeoutMs), stallMs: route.stallMs(), capMs: route.firstWait(timeoutMs) + route.transferMs(MAX_RECORD_BYTES * 2) })
  try {
    const response = await fetch(`${origin}/name/${key}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.any([signal, clock.signal])
    })
    clock.progress()
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(`${origin} answered ${String(response.status)}`)
    }
    const body = JSON.parse(new TextDecoder().decode(await readCapped(response, MAX_RECORD_BYTES * 2, () => { clock.progress() }))) as { record?: unknown }
    if (typeof body.record !== 'string') throw new Error(`${origin}: no record in the answer`)
    return Uint8Array.from(atob(body.record), (c) => c.charCodeAt(0))
  } finally {
    clock.finish()
  }
}

export interface IpnsSources {
  /** The time a record's validity is judged by: this computer's, corrected by a measured lead where one is known. Absent: this computer's. */
  readonly now?: () => number
  readonly pool: GatewayPool
  /** Asked after the gateways: some names publish their record only there. */
  readonly nameServices: readonly string[]
  /** A name service is asked only once every gateway has given no record, never beside them, so it learns only the names they could not answer. */
  readonly nameServicesAfter?: boolean
}

/** One source's raw bytes -- gateways go through `askGateway` (noted
 * against the pool's health, so a 429 or an outage cools that gateway the
 * same way a block fetch would), a name service is a plain, unscheduled
 * fetch. Throws with the reason it gives. */
async function readSource (name: string, kind: 'gateway' | 'name-service', sources: IpnsSources, key: string, fetch: Fetch, timeoutMs: number, signal: AbortSignal): Promise<Uint8Array> {
  try {
    if (kind === 'gateway') {
      return await askGateway(
        sources.pool, fetch, name,
        { url: `${name}/ipns/${key}?format=ipns-record`, accept: 'application/vnd.ipfs.ipns-record', timeoutMs, maxBytes: MAX_RECORD_BYTES },
        async (response, progress) => await readCapped(response, MAX_RECORD_BYTES, progress),
        signal
      )
    }
    return await readNameServiceRecord(name, key, fetch, sources.pool.route, timeoutMs, signal)
  } catch (error) {
    if (error instanceof GatewayFailure) throw error
    throw new Error(error instanceof TooLarge ? `${name} sent more than a record may be` : `${name}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Gateways that are not cooling. When every usable one is, waits once for
 * the soonest (bounded), then asks the cooling ones anyway: there is one
 * lookup per mount, so skipping them all would fail the mount untried. */
async function gatewaysToAsk (pool: GatewayPool, timeoutMs: number, signal: AbortSignal): Promise<string[]> {
  const ready = pool.candidates()
  if (ready.length > 0 || pool.usable().length === 0) return ready
  const waitMs = Math.min((pool.nextReadyAt() ?? pool.now()) - pool.now(), timeoutMs, MAX_COOLDOWN_WAIT_MS)
  if (waitMs > 0) await sleepOrAbort(waitMs, signal)
  const after = pool.candidates()
  return after.length > 0 ? after : pool.usable()
}

/**
 * `ipnsValidator`, with the record's end of life judged by `now`. The package reads this computer's clock, and checks the
 * validity last, so its "expired" means everything else passed; it is judged again here either way, so a record the
 * local clock still allows is refused when `now` is past it.
 */
export async function checkIpnsRecord (routingKey: Uint8Array, bytes: Uint8Array, now: () => number): Promise<void> {
  try {
    await ipnsValidator(routingKey, bytes)
  } catch (error) {
    if ((error as { name?: unknown }).name !== 'RecordExpiredError') throw error
  }
  if (!(Date.parse(unmarshalIPNSRecord(bytes).validity) >= now())) throw new RecordExpired('record has expired')
}

class RecordExpired extends Error {
  override readonly name = 'RecordExpiredError'
}

/** The passes of `sources`, raced in turn until one ends the lookup: one over all of them, or the gateways and then the name services. */
async function raceSources<T> (gateways: readonly string[], sources: IpnsSources, run: (candidates: readonly string[]) => Promise<PassResult<T>>): Promise<PassResult<T>> {
  if (sources.nameServicesAfter !== true) return await run([...gateways, ...sources.nameServices])
  const first = await run(gateways)
  if (first.kind !== 'exhausted' || sources.nameServices.length === 0) return first
  const second = await run(sources.nameServices)
  return second.kind !== 'exhausted' ? second : { ...second, lied: first.lied || second.lied, retryable: first.retryable || second.retryable, reasons: [...first.reasons, ...second.reasons] }
}

/** Returns the highest sequence among the records verified within `IPNS_SETTLE_GRACE_MS` of the first (sooner once
 * no source is left to ask). Throws a ResolutionError: `unverifiable` once a source has lied or every
 * record offered is older than one seen before, otherwise `unavailable`. */
export async function resolveIpnsKey (
  key: string, fetch: Fetch, sources: IpnsSources, sequences: SequenceStore,
  limits: Pick<IpfsLimits, 'blockTimeoutMs' | 'hedgeDelayMs' | 'recordTimeoutMs'>, signal: AbortSignal, onRefusal: (refusal: Refusal) => void
): Promise<VerifiedIpnsRecord> {
  const multihash = CID.parse(key, base36).multihash
  // A key is an inlined public key (identity) or a hash of one (sha2-256); nothing else names an IPNS key.
  if (multihash.code !== 0x00 && multihash.code !== 0x12) throw new ResolutionError('unsupported', `IPNS name ${key} is not a key this build can check`)
  const routingKey = multihashToIPNSRoutingKey(multihash as typeof multihash & { code: 0x00 | 0x12 })
  const recordTimeoutMs = limits.recordTimeoutMs ?? limits.blockTimeoutMs
  const floor = sequences.highest(key)
  const nameServices = new Set(sources.nameServices)
  let ended: { sequence: bigint, validUntil: number } | undefined
  const notFoundBy = new Set<string>()

  /** A source of the pool refused the connection, which its pool takes as its answer that it is not running. */
  let notRunning = false
  const attempt = async (source: string, attemptSignal: AbortSignal): Promise<AttemptOutcome<VerifiedIpnsRecord>> => {
    let bytes: Uint8Array
    try {
      bytes = await readSource(source, nameServices.has(source) ? 'name-service' : 'gateway', sources, key, fetch, recordTimeoutMs, attemptSignal)
    } catch (error) {
      if (error instanceof GatewayFailure && error.refused) notRunning = true
      if (error instanceof GatewayFailure && error.status === 404 && !nameServices.has(source)) notFoundBy.add(source)
      return { kind: 'failed', retryable: false, reason: (error as Error).message }
    }
    try {
      await checkIpnsRecord(routingKey, bytes, sources.now ?? Date.now)
    } catch (error) {
      const name = (error as { name?: unknown }).name
      if (typeof name === 'string' && FORGED.has(name)) {
        onRefusal({ source, resource: `/ipns/${key}` })
        // A name service is never one of the pool's gateways, so there is nothing to drop.
        if (!nameServices.has(source)) sources.pool.refuse(source)
        return { kind: 'lied', reason: `${source}: ${(error as Error).message}` }
      }
      // The validator checks the signature before the end, so a record that ended was signed by the key.
      if (name === ENDED) {
        const old = unmarshalIPNSRecord(bytes)
        if (ended === undefined || old.sequence > ended.sequence) ended = { sequence: old.sequence, validUntil: Date.parse(old.validity) }
      }
      return { kind: 'failed', retryable: false, reason: `${source}: ${(error as Error).message}` }
    }
    const record = unmarshalIPNSRecord(bytes)
    if (floor !== undefined && record.sequence < floor) {
      return { kind: 'failed', retryable: false, reason: `${source} offered sequence ${String(record.sequence)}, older than ${String(floor)} seen before` }
    }
    return { kind: 'verified', value: { key, sequence: record.sequence, value: record.value, bytes, validUntil: Date.parse(record.validity) } }
  }

  // Raced like a block, so a gateway that hangs costs the hedge delay, not its whole timeout.
  const gateways = await gatewaysToAsk(sources.pool, recordTimeoutMs, signal)
  const settle = { graceMs: Math.min(sources.pool.route.wait(IPNS_SETTLE_GRACE_MS), recordTimeoutMs), prefers: (candidate: VerifiedIpnsRecord, current: VerifiedIpnsRecord) => candidate.sequence > current.sequence }
  let result: PassResult<VerifiedIpnsRecord>
  try {
    result = await raceSources(gateways, sources, async (candidates) => await racePass(candidates, attempt, sources.pool.route.wait(limits.hedgeDelayMs), signal, settle))
  } catch (error) {
    // racePass rejects only for the caller's own signal.
    throw new ResolutionError('unavailable', `IPNS name ${key}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (result.kind === 'fatal') throw result.error
  if (result.kind === 'verified') {
    sequences.record(key, result.value.sequence)
    sequences.seen?.(result.value)
    return result.value
  }
  const rolledBack = floor !== undefined && result.reasons.some((r) => r.includes('older than'))
  // Nothing gave a record and a source that is not running was among those asked: no wait brings the record, which only a running source holds.
  if (notRunning && !result.lied && !rolledBack) throw new SourceNotRunning(`IPNS name ${key}: ${result.reasons.join('; ')}`)
  const error = new IpnsLookupFailed(result.lied || rolledBack ? 'unverifiable' : 'unavailable', `IPNS name ${key}: ${result.reasons.join('; ') || 'no source left to ask'}`, result.lied || rolledBack, ended, [...notFoundBy], rolledBack && !result.lied)
  error.plain = {
    page: result.lied || rolledBack
      ? 'What Orivon was told about this address was forged or out of date, so none of it was used.'
      : 'Orivon could not find out what this address points to: nobody it asked answered with it. Whoever publishes it may be offline; try again later.',
    log: [...new Set(result.reasons)].join('; ') || 'no source left to ask'
  }
  throw error
}

/** Highest sequences for this session only; the verifier host supplies a persistent one. */
export function memorySequenceStore (): SequenceStore {
  const highest = new Map<string, bigint>()
  return {
    highest: (key) => highest.get(key),
    record: (key, sequence) => {
      const current = highest.get(key)
      if (current === undefined || sequence > current) highest.set(key, sequence)
    },
    clear: () => { highest.clear() }
  }
}
