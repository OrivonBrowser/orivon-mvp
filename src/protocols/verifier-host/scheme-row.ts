// The rows of the load order that an integration brought with its protocol declaration: a name whose record names an address of one of the integration's schemes is
// read by asking that integration, called with the record's own authority, and its page is served at the name's own origin. The integration that reads a row is the
// one that declared it, whichever integration the scheme is in use with. The name is not looked up again: the walk proved the record, so the integration is asked
// about the address and nothing else. The bytes are the integration's word, so the row serves only a read that names the record's own address, twice: in the
// spelling it gives the address and in the identity of the mount. Nothing here knows which integration it is.

import type { InstalledRow } from '../resolution/load-order.js'
import { firstStep } from '../resolution/pointer-chain.js'
import type { DataGatherer, MountedSite } from '../resolution/providers.js'
import { dnsNameOf, publishedPointerOf, recordAddressOf } from '../resolution/record-address.js'
import { shortDnslinkValue } from '../resolution/pointer-text.js'
import { recordTypeOf } from '../resolution/walk.js'
import type { RecordAddress } from '../resolution/record-address.js'
import { ResolutionError } from '../resolution/records.js'
import type { NameRecord, PointerStep, RecordType } from '../resolution/records.js'
import { integrationLabel } from '../scheme-claims.js'
import type { SchemeClaim } from '../scheme-claims.js'
import type { LoadSource } from '../protocol.js'
import type { StepReport } from '../resolution/progress.js'
import { NoIntegrationNow } from './scheme-answerer.js'
import type { SchemeAnswerer } from './scheme-answerer.js'
import { schemeSourceOf } from './provenance-limits.js'
import type { SchemeRowSource } from './scheme-row-source.js'

/** What a row asks, which the host binds once the scheme's answerer exists: the answerer's two calls, each told whom to ask (`via`) in place of the scheme's own claim. */
export interface SchemeReads {
  /** Throws the refusal when the integration that reads `via` may not be asked at all for this load: the first thing a row does, so a refused read looks nothing up and wakes nothing. */
  readonly admit?: (via: SchemeClaim) => void
  readonly canonical: (scheme: string, written: string, signal: AbortSignal | undefined, scope: undefined, partition: string | undefined, via: SchemeClaim) => Promise<string>
  readonly mount: (scheme: string, name: string, partition: string | undefined, signal: AbortSignal | undefined, progress: undefined, scope: undefined, via: SchemeClaim, report?: StepReport) => Promise<MountedSite>
}

/** The reads of a host with no integration bound to them yet: nothing is asked, and the row says no integration is on. */
export const NO_SCHEME_READS: SchemeReads = {
  canonical: async (scheme) => { throw new NoIntegrationNow(scheme) },
  mount: async (scheme) => { throw new NoIntegrationNow(scheme) }
}

/** What the browser reads of a DNS name for a row: the value the name publishes that names content, which is all the integration is handed of the name. */
export type DnsValueOf = (name: string, signal: AbortSignal | undefined) => Promise<string>

/** The reads of a host that reads no DNS name: a record that names one is not loaded. */
export const NO_DNS: DnsValueOf = async () => { throw new ResolutionError('unsupported', 'this host reads no DNS names') }

interface Addressed {
  readonly record: NameRecord
  /** Absent for a record that names a DNS name no value has been read for: `dns` is that name. */
  readonly address: RecordAddress | undefined
  readonly dns: string | undefined
}

/** The first record of `records` of the row's type that names an address an integration may be asked to read, or a DNS name whose value names one. */
function addressedBy (records: readonly NameRecord[], type: string): Addressed | undefined {
  for (const record of records) {
    if (recordTypeOf(record) !== type) continue
    const address = recordAddressOf(record)
    if (address !== undefined) return { record, address, dns: undefined }
    const dns = dnsNameOf(record)
    if (dns !== undefined) return { record, address: undefined, dns }
  }
  return undefined
}

/** The integration's own words for an address it will not read, given as the integration's under its name, as the error of a record this build cannot load: another chain is not a failure of the address. */
function saidBy (error: unknown, label: string): unknown {
  return error instanceof ResolutionError && error.failure === 'invalid-name' ? new ResolutionError('unsupported', `${label} says: ${error.said ?? error.message}`) : error
}

/** The words of a value a DNS name published whose root nobody served, for the walk to pass over: `error` is what the read said, kept as the reason. */
const passedOverWords = (value: string, error: ResolutionError): ResolutionError =>
  new ResolutionError('unavailable', `no source served the root of its DNSLink value ${shortDnslinkValue(value)} (${error.message})`, error.sourceFault, error.said)

/**
 * Whether the integration serves the content of `record` before the walk takes it, which is asked only of a value a DNS name published while the walk has another record to go on to: a value whose
 * content nobody serves is then passed over for the next, in words that name the value. A name with one value, or the last of them, is taken as any record is and fails at its first read.
 */
async function servedOrPassedOver (site: MountedSite, record: NameRecord, signal: AbortSignal | undefined): Promise<void> {
  const value = record.pointer.kind === 'dnslink' ? record.pointer.target : undefined
  if (value === undefined || site.stat === undefined) return
  try {
    await site.stat('/', signal)
  } catch (error) {
    // An integration that leaves the optional form out cannot say, which is nothing against the value: the mount is taken.
    if (error instanceof ResolutionError && error.failure === 'unsupported') return
    if (!(error instanceof ResolutionError) || error.failure !== 'unavailable') throw error
    throw passedOverWords(value, error)
  }
}

/**
 * A mount that could not be made, for a value a DNS name published while the walk has another record to go on to, said in words that name the value: the integration is handed the content
 * the name publishes and nothing of the name, so what it says of a root nobody serves names the address, and the person is told which of the name's values was passed over. A failure that
 * says more than "could not be had" (a held or offered source, an integration that is not running) keeps its own kind, which the walk acts on.
 */
function mountPassedOver (error: unknown, record: NameRecord, fallback: boolean | undefined): unknown {
  const value = fallback === true && record.pointer.kind === 'dnslink' ? record.pointer.target : undefined
  if (value === undefined || Object.getPrototypeOf(error) !== ResolutionError.prototype || (error as ResolutionError).failure !== 'unavailable') return error
  return passedOverWords(value, error as ResolutionError)
}

/** The DNSLink values one record is followed through, a value naming another DNS name leading to the next: the limit a cycle of records ends at. */
const MAX_DNSLINK_HOPS = 4

/**
 * The record and address a row asks about: a record that names a DNS name is read by the browser, which gives the integration the value the name publishes and nothing of the name.
 * A value that names another DNS name is read in the same way, up to `MAX_DNSLINK_HOPS`, and the address is that of the last value. `hops` are those reads as steps of the chain,
 * so the name's evidence and the chain's verdict name the DNS the value came through.
 */
async function addressOfNamed (named: Addressed, dns: DnsValueOf, signal: AbortSignal | undefined, report: ((line: string) => void) | undefined): Promise<{ readonly record: NameRecord, readonly address: RecordAddress, readonly hops: readonly PointerStep[] }> {
  const hops: PointerStep[] = []
  const read = async (domain: string): Promise<string> => {
    if (hops.length >= MAX_DNSLINK_HOPS) throw new ResolutionError('unsupported', `${domain} is more than ${String(MAX_DNSLINK_HOPS)} DNSLink records away`)
    report?.(`Reading what ${domain} publishes`)
    const value = await dns(domain, signal)
    hops.push({ step: 'dnslink', domain, target: value })
    return value
  }
  let { record } = named
  if (named.address === undefined && record.pointer.kind === 'dnslink') record = { ...record, pointer: { ...record.pointer, target: await read(named.dns as string) } }
  const type = recordTypeOf(record) ?? record.type as RecordType
  let pointer = record.pointer
  for (let next = publishedPointerOf(type, pointer); next?.kind === 'dnslink'; next = publishedPointerOf(type, pointer)) {
    // A value the record already held was read from its domain too, so it is the first step.
    if (hops.length === 0 && pointer.kind === 'dnslink') hops.push({ step: 'dnslink', domain: pointer.domain, target: pointer.target as string })
    pointer = { ...next, target: await read(next.domain) }
  }
  const address = pointer === record.pointer ? named.address ?? recordAddressOf(record) : recordAddressOf({ type: record.type, pointer })
  if (address === undefined) throw new ResolutionError('unsupported', `${named.dns ?? 'the name'} publishes no value an integration can read`)
  return { record, address, hops }
}

/** Whom a call made for `source`'s row asks: the integration that reads it, by the handle main maps back to the row, so the call is told the row it serves. */
export const viaOfRow = (source: SchemeRowSource): SchemeClaim => ({ scheme: source.scheme, followsNames: false, ...(source.reachesNode === true ? { reachesNode: true as const } : {}), by: { row: source.handle, name: source.name, ...(source.site === undefined ? {} : { site: source.site }) } })

export function createSchemeGatherer (source: SchemeRowSource, reads: () => SchemeReads, dns: DnsValueOf = NO_DNS): DataGatherer {
  const via = viaOfRow(source)
  return {
    id: source.row,
    supports: (records) => addressedBy(records, source.record) !== undefined,
    async mount (name, records, signal, partition, hints): Promise<MountedSite> {
      if (source.idle === true) throw new NoIntegrationNow(source.scheme)
      const named = addressedBy(records, source.record)
      if (named === undefined) throw new ResolutionError('unsupported', `no record of ${name} names an address of ${source.scheme}://`)
      // Before the name's DNS value is looked up: a load this integration may not serve reads nothing.
      const asked = reads()
      asked.admit?.(via)
      const { record, address, hops } = await addressOfNamed(named, dns, signal, hints?.report)
      const label = integrationLabel(via.by)
      hints?.report?.(`Asking ${label} to read the ${address.noun}`)
      // The address goes as the record wrote it: the integration says which it reads, and its refusal is what the person is told, under its name.
      const spelled = await asked.canonical(source.scheme, address.written, signal, undefined, partition, via).catch((error: unknown) => { throw saidBy(error, label) })
      if (!address.spelledAs(spelled)) throw new ResolutionError('unverifiable', `${label} named a ${address.noun} other than the one ${name} names`, true)
      const site = await asked.mount(source.scheme, spelled, partition, signal, undefined, undefined, via, hints?.report).catch((error: unknown) => { throw mountPassedOver(error, record, hints?.fallback) })
      const identity = site.root !== undefined && 'identity' in site.root ? site.root.identity : undefined
      if (identity === undefined) throw new ResolutionError('unverifiable', `${label} did not say which ${address.noun} it read`, true)
      if (!address.identifies(identity)) throw new ResolutionError('unverifiable', `${label} read a ${address.noun} other than the one ${name} names`, true)
      if (hints?.fallback === true) await servedOrPassedOver(site, record, signal)
      return { ...site, pointers: [firstStep(name, record), ...hops], servedFrom: { via: { ...schemeSourceOf(via.by), scheme: source.scheme, spelling: spelled } } }
    }
  }
}

/** What the table says of `source`'s row: the type of record it loads, the integration that reads it and the words the declaration gave it. */
export const installedOfRow = (source: SchemeRowSource): InstalledRow => ({ type: source.record as RecordType, name: source.name, integration: source.name, ...(source.reachesNode === true ? { reachesNode: true as const } : {}), ...(source.checksIdentity === true ? { checksIdentity: true as const } : {}), ...source.words })

/** The row, as a protocol offers it: its pages are the integration's, so a name it loads is shown under the scheme that integration serves. */
export function schemeRow (source: SchemeRowSource, reads: () => SchemeReads, dns: DnsValueOf = NO_DNS): LoadSource {
  return { row: source.row, gatherer: createSchemeGatherer(source, reads, dns), scheme: source.scheme, installed: installedOfRow(source) }
}
