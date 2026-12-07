// The protocol part of the site-info popover: how a `.eth` name or an
// `ipfs://` address led to its content, in words, and the content evidence
// the Website level is judged from. For a page served live by the verifier,
// or an app installed from IPFS and served from its pin.

import type { ContentAddress } from '../../broker/policy/pin.js'
import { pointerChainVerdict } from '../../protocols/resolution/pointer-chain.js'
import { shortDnslinkValue } from '../../protocols/resolution/pointer-text.js'
import { loadedUnderOf, provenFirstResolver, unprovenFirstHop } from '../../protocols/resolution/loaded-under.js'
import { HELIOS, carriedResolverName, rootId } from '../../protocols/resolution/records.js'
import { recordTypeOf } from '../../protocols/resolution/walk.js'
import type { AnsweredBy, ContentPointer, PointerStep, Provenance, RecordType, SourceFailure } from '../../protocols/resolution/records.js'
import { CHECK_WORDS, rowNameOf } from '../../protocols/resolution/load-order.js'
import { recordAddressOf } from '../../protocols/resolution/record-address.js'
import type { InstalledRows } from '../../protocols/resolution/load-order.js'
import { RECORD_KEYS } from '../../protocols/resolution/record-keys.js'
import type { ContentEvidence } from '../../trust/website-level.js'
import type { GivenUnder } from '../../broker/grants/code-grant-storage.js'
import { checkReport } from '../../standards/record-identity.js'
import type { ReportCheck } from '../../standards/record-identity.js'
import { UNREPLIED_ROW } from '../../protocols/verifier-host/protocol.js'
import type { CrossCheckReport, SiteProvenance } from '../../protocols/verifier-host/protocol.js'
import { ago } from './status-view.js'

/** Source addresses that have a name of their own, by address: the nodes Orivon runs, whose endpoints are known to main alone. */
export type EndpointNames = Readonly<Record<string, string>>

export interface EvidenceRow {
  readonly term: string
  readonly value: string
}

/** What comparing a site's files with a second source found, in the words every surface uses. `muted`: nothing was found either way. */
export interface CrossCheckWords {
  readonly text: string
  readonly tone: 'ok' | 'danger' | 'muted'
}

/** Which source loaded a page and what that proves, in the words every surface uses. */
export interface LoadedFrom {
  /** The row of the load order that served the page. */
  readonly row: string
  /** The source by the name the person reads it under. */
  readonly name: string
  /** The source and what stands behind its bytes: "Orivon's IPFS node · verified". */
  readonly text: string
  /** `ok`: every byte was checked. `warn`: nothing vouches for the bytes. `danger`: they travelled in the clear. */
  readonly tone: 'ok' | 'warn' | 'danger'
  /** The record the source loaded, in words. */
  readonly record: string
  /** One line for each source tried before this one that could not serve. */
  readonly failed: readonly string[]
  /** The lines of `failed` whose source sent data that failed its check, which is a fault of the source and not an outage. */
  readonly faulty: readonly string[]
  /** Present when the person's own yes put the page on this source. */
  readonly choice?: 'chosen'
  /** Present while the cross-check is on for the site. */
  readonly crossCheck?: CrossCheckWords
  /** Present when an integration served the page for a scheme it claims: the surfaces say "Served by" and it is no row of the load order, so nothing about it can be chosen. */
  readonly protocol?: { readonly scheme: string, readonly address: string }
  /** The integration the row asked for the page's bytes (the Web3 row asks the one that serves web3:// addresses): its row handle and its name, which limit the page as the row's own source does. */
  readonly via?: { readonly row: string, readonly name: string }
  /** The installed row whose word the page's bytes are checked by (`ServedFrom.checkedBy`): the identity it reported is the check, so what it is rated at limits the page. */
  readonly checkedBy?: { readonly row: string, readonly name: string }
}

/** The row of the person's name resolvers that chose a page's record: its registry id and the name the person reads it under. */
export interface ResolverRow {
  readonly row: string
  readonly name: string
}

/** What the page's trust calls a row the verifier named and main no longer holds. */
export const FORGOTTEN_RESOLVER = 'a name resolver this browser no longer holds'

/** What the page's trust calls the row of a mount main could not tie to a reply (`UNREPLIED_ROW`). */
export const UNCHECKED_RESOLVER = 'a name resolver this browser cannot check'

/** The row a handle stands for, as the registry holds it now; undefined for a handle no row of the list has. */
export type ResolverRowOf = (handle: string) => ResolverRow | undefined

/** What the page's trust calls an Ethereum node the verifier named and main no longer holds. */
export const FORGOTTEN_NODE = 'an Ethereum node this browser no longer holds'

/** The registry row of the Ethereum node a handle of the list last sent the verifier host stands for, with the name the person reads it by; undefined for a handle that list does not hold. */
export type NodeRowOf = (handle: string) => ResolverRow | undefined

/** The rows of the nodes the handles name, once each; the light client that ran inside the verifier host (`HELIOS`) has no row, and a handle main does not hold is a row nobody has rated (`DESIGN.md`). */
export function nodeRowsOf (handles: readonly string[], nodeRowOf: NodeRowOf): readonly ResolverRow[] | undefined {
  const rows = new Map<string, ResolverRow>()
  for (const handle of handles) {
    if (handle === HELIOS.id) continue
    const found = nodeRowOf(handle)
    const unheld = `node:${handle}`
    rows.set(found?.row ?? unheld, found ?? { row: unheld, name: FORGOTTEN_NODE })
  }
  return rows.size === 0 ? undefined : [...rows.values()]
}

/** The nodes a live mount's records were read through: the node that answered each chain step, and the nodes a name resolver's own reads went through. */
const nodeHandlesOf = (pointers: readonly PointerStep[]): readonly string[] =>
  pointers.flatMap((step) => {
    if (step.step !== 'contenthash') return []
    const { provenance } = step
    return provenance.via === 'chain' ? [provenance.answeredBy.id] : provenance.via === 'integration' ? provenance.provedBy ?? [] : []
  })

/** Whether a name resolver's record names no provider its own reads went through (`provedBy` absent or empty), so it rests on the resolver's row alone (`DESIGN.md`). */
const namesNoReader = (pointers: readonly PointerStep[]): boolean =>
  pointers.some((step) => step.step === 'contenthash' && step.provenance.via === 'integration' && (step.provenance.provedBy ?? []).length === 0)

export interface NameEvidence {
  /** Undefined when nothing says what content this name points to. */
  readonly content: ContentEvidence | undefined
  /** Undefined for a protocol that reads from one kind of source only, or a provenance that names none. */
  readonly loadedFrom: LoadedFrom | undefined
  /** The row of the person's name resolvers that chose the record this page loaded from; absent when no row did (an address, a pin). A row main no longer holds is named `FORGOTTEN_RESOLVER`, never left out. */
  readonly resolvedBy?: ResolverRow
  /**
   * The rows of the Ethereum nodes whose answers the record was read from, or that a name resolver's own reads went through (each one a row of the person's node order), which hold the page to what they are rated at
   * as the resolver's row does: a page is never shown above the level of the node that proved its name. A node main no longer holds is named `FORGOTTEN_NODE`, never left out. Absent when no node answered.
   */
  readonly provedBy?: readonly ResolverRow[]
  /** Present when a name resolver chose the record and main named no provider its reads went through (`namesNoReader`): the page is held to the nodes of a resolver that declares one, as one no node proved. */
  readonly readersUnnamed?: true
  /** The rows that could load this name, each with the record it would load, in the order the walk tries them: what a person may choose between. Empty when the evidence is not a live mount's. */
  readonly candidates?: readonly { readonly row: string, readonly record: RecordType }[]
  /** The types of the name's records some row could load: a row of one of them is a candidate even when the walk did not reach it. */
  readonly recordTypes?: readonly RecordType[]
  /** The page's bytes came over plain HTTP from the web server the name's record named, whatever checked them afterwards: set by a live mount only. */
  readonly plainHttp?: boolean
  /** Whether every hop from the name to the content was verified: the Delivery level's D2, when the content is also content-addressed. */
  readonly nameProven: boolean
  /** The popover's one line about the name. */
  readonly line: string
  readonly rows: readonly EvidenceRow[]
}

function shortId (id: string): string {
  return id.length > 22 ? `${id.slice(0, 12)}…${id.slice(-8)}` : id
}

function blockNumber (block: number): string {
  return block.toLocaleString('en-US')
}

/** What a node said about a name and how much that proves, in the words the popover and the pin share. */
function nodeWords (node: AnsweredBy, block: number | undefined, tail = ''): string {
  const at = block === undefined ? '' : ` at block ${blockNumber(block)}`
  return node.proven ? `Proven by ${node.provider}${at}${tail}` : `As ${node.provider} said${at}, not proven${tail}`
}

/** The contract's offchain-lookup check ran inside the node's own call, so it is a check only when that node proves its answers. */
function offchainTail (offchain: boolean, node: AnsweredBy): string {
  if (!offchain) return ''
  return node.proven ? ', through an offchain resolver the contract checked' : ', through an offchain resolver'
}

/** What an installed name resolver said about a name and how much that proves: its word on its own proof, shown as its word. */
function resolverWords (resolver: { readonly provider: string, readonly proven: boolean, readonly block?: number | undefined }): string {
  const at = resolver.block === undefined ? '' : ` at block ${blockNumber(resolver.block)}`
  return resolver.proven ? `${resolver.provider} said, proven${at}` : `As ${resolver.provider} said${at}, not proven`
}

function provenLine (provenance: Provenance): string {
  switch (provenance.via) {
    case 'chain': return nodeWords(provenance.answeredBy, provenance.block, offchainTail(provenance.offchain, provenance.answeredBy))
    case 'fixture': return 'A test fixture, not proven'
    case 'integration': return resolverWords(provenance)
    case 'dns': return `Read from DNS (${provenance.domain}), unverified`
    case 'address': return 'Read from the address itself'
  }
}

/** What an `ipfs://`, `ipns://`, `bzz://` or `eth://` address itself establishes: only a CID names the content outright. */
function addressLine (pointer: ContentPointer, viaFeed: boolean): string {
  switch (pointer.kind) {
    case 'ipfs': return "The address is the content's own hash"
    case 'ipns-key': return 'The address is a key; the content is whatever its signed record names'
    case 'dnslink': return 'The address is a DNS name, followed through DNSLink'
    case 'swarm': return viaFeed ? 'The address names a Swarm feed; the content is whatever its newest signed update names' : "The address is the content's own hash"
    case 'url': return `The address names a web server (${new URL(pointer.url).host}), which nothing proves`
    case 'arweave': return 'The address names Arweave content'
    case 'magnet': return 'The address names a torrent, by its info-hash'
    case 'ethfs': return 'The address names an EthFS file, by the pointer of its File'
    case 'web3': return 'The address names a contract that serves a site through web3://'
    case 'ddoc-root': return 'The address names a DDOC bundle, by its hash'
    case 'link': return 'The address is a link, which is shown and never loaded'
    case 'unsupported': return `The address names ${pointer.protocol} content, which this build cannot load`
  }
}

function stepRow (step: PointerStep, viaFeed: boolean): EvidenceRow {
  switch (step.step) {
    case 'contenthash': return step.provenance.via === 'address' ? { term: 'Address', value: addressLine(step.pointer, viaFeed) } : { term: 'Name', value: provenLine(step.provenance) }
    case 'ipns-record': return { term: 'IPNS record', value: step.viaSource === undefined ? `Signed by its key ${shortId(step.key)}, sequence ${step.sequence.toString()}` : `${step.viaSource} says it followed the key ${shortId(step.key)}, which Orivon did not check` }
    case 'dnslink': return { term: 'DNSLink', value: step.viaSource === undefined ? `Via DNS: ${step.domain}, which anyone on the network path could forge` : `${step.viaSource} says it followed the DNS name ${step.domain}, which Orivon did not check` }
    case 'swarm-feed': return { term: 'Swarm feed', value: `Update ${step.index.toString()}, signed by its owner ${shortId(step.owner)}` }
  }
}

/** The name a source goes by in the popover: an address a person would not recognise (a node's own, on loopback) is named by what it is, and any other source by itself. */
function sourceName (source: string, endpointNames: EndpointNames): string {
  return endpointNames[source] ?? source
}

/** The web server a mount's record named, when it is one. */
function serverOf (provenance: SiteProvenance): { host: string, scheme: 'https' | 'http' } | undefined {
  for (const step of provenance.pointers) {
    if (step.step === 'contenthash' && step.pointer.kind === 'url' && URL.canParse(step.pointer.url)) return { host: new URL(step.pointer.url).host, scheme: step.pointer.scheme }
  }
  return undefined
}

/** The evidence a server alone gives: where the record sent the page, with nothing tying its files to the name. */
function serverEvidence (provenance: SiteProvenance): ContentEvidence | undefined {
  const server = serverOf(provenance)
  return server === undefined ? undefined : { source: 'live', server: server.host, protected: server.scheme === 'https' }
}

/** The Ethereum node or the installed name resolver that said where the name points without proving it, when the first hop came from one. */
const unprovenNode = (provenance: SiteProvenance): string | undefined => unprovenFirstHop(provenance.pointers)

/** Why the identity the source reported is not one the record allows, checked here as the host checked it (`../../standards/record-identity.ts`); undefined when it is. */
function reportCheck (provenance: SiteProvenance): ReportCheck | undefined {
  const first = provenance.pointers[0]
  if (first?.step !== 'contenthash') return undefined
  const type = recordTypeOf({ type: first.record ?? 'contenthash', pointer: first.pointer })
  return type === undefined ? undefined : checkReport(type, first, provenance.root, provenance.pointers)
}

function refusedReport (provenance: SiteProvenance): string | undefined {
  const check = reportCheck(provenance)
  return check === undefined || check.ok ? undefined : check.reason
}

/** A contract a name's `web3` record names, read by the integration that serves web3:// addresses: filed under the subject that integration's own page of the same contract has (`protocol-evidence.ts`; `DESIGN.md`). */
function contractEvidence (provenance: SiteProvenance): ContentEvidence | undefined {
  const first = provenance.pointers[0]
  const via = provenance.servedFrom?.via
  if (first?.step !== 'contenthash' || first.pointer.kind !== 'web3' || via === undefined) return undefined
  const identity = provenance.root !== undefined && 'identity' in provenance.root ? provenance.root.identity : undefined
  const named = recordAddressOf({ type: first.record ?? 'contenthash', pointer: first.pointer })
  if (named === undefined || via.scheme === undefined || via.spelling === undefined || !named.spelledAs(via.spelling) || identity === undefined || !named.identifies(identity)) return undefined
  return { source: 'live', address: `${via.scheme}://${via.spelling}`, integration: via.name, identity }
}

/**
 * A CID, a DDOC hash tree that was checked, the identity (`arw:`, `btmh:`, `btih:`, `ethfs:`) a source reported and the record allows, the address of a contract an
 * integration read, or only the web server the record named. A report the record does not allow is no evidence of anything.
 */
function contentOf (provenance: SiteProvenance, pointersVerified: boolean): ContentEvidence | undefined {
  const contract = contractEvidence(provenance)
  if (contract !== undefined) return refusedReport(provenance) === undefined ? contract : undefined
  const root = provenance.root
  if (root === undefined) return serverEvidence(provenance)
  if (refusedReport(provenance) !== undefined) return undefined
  const unprovenBy = unprovenNode(provenance)
  const provenBy = provenFirstResolver(provenance.pointers)
  const said = { ...(unprovenBy === undefined ? {} : { unprovenBy }), ...(provenBy === undefined ? {} : { provenBy }) }
  const check = 'identity' in root ? reportCheck(provenance) : undefined
  if ('identity' in root && !(check?.ok === true && check.fixed)) return serverEvidence(provenance)
  if ('identity' in root) return { source: 'live', identity: root.identity, pointersVerified, ...said }
  if (root.kind === 'ddoc' && provenance.ddoc.status === 'unchecked') return serverEvidence(provenance)
  const evidence = root.kind === 'ddoc'
    ? { source: 'live' as const, tree: root.bundleHash, pointersVerified, ...said }
    : { source: 'live' as const, cid: root.cid, pointersVerified, ...said }
  return provenance.ddoc.status === 'failed' ? { ...evidence, failedResource: provenance.ddoc.resource } : evidence
}

/**
 * Whether the load behind `provenance` was one Orivon checked (`../../protocols/resolution/loaded-under.ts`). What a grant given during the load is
 * recorded as, so that broad grants given while it was checked are asked about again on the first load that is not.
 */
export function loadedUnder (provenance: SiteProvenance): GivenUnder {
  return loadedUnderOf(provenance)
}

/**
 * `provenance` as it reads when the word of the reader that checked its bytes does not count (`checkerWordCounts`): the words are those of bytes nothing checked, and the reader stays named, so that what it is
 * rated at still limits the page. A load no reader's word checked is returned as it is.
 */
export function withoutReadersCheck (provenance: SiteProvenance): SiteProvenance {
  const served = provenance.servedFrom
  return served?.checkedBy === undefined || served.checks !== 'verified' ? provenance : { ...provenance, servedFrom: { ...served, checks: 'unchecked' } }
}

/** A source by the name the Settings table gives its row, and for a web server also the host its record gave. `installed` names the rows installed integrations brought. */
function rowLabel (row: string, installed: InstalledRows, host?: string): string {
  const name = rowNameOf(row, installed)
  return (row === 'https' || row === 'http') && host !== undefined ? `${name} (${host})` : name
}

function failureLine (failure: SourceFailure, installed: InstalledRows): string {
  const label = rowLabel(failure.source, installed)
  return failure.sourceFault ? `${label} sent data that failed its check` : `${label} could not load it: ${failure.message}`
}

/** The record a mount loaded: the owner's own, one of the name's text records by its key, or one value of a DNS name's DNSLink. */
function recordWords (provenance: SiteProvenance, record: RecordType | undefined): string {
  const named = provenance.pointers.find((step) => step.step === 'contenthash')
  if (named?.step === 'contenthash') {
    if (named.pointer.kind === 'dnslink' && named.pointer.target !== undefined) {
      return named.record === undefined ? 'Site Owner Default record (the first DNSLink value)' : `its DNSLink value ${shortDnslinkValue(named.pointer.target)}`
    }
    if (named.provenance.via === 'address') return 'the address itself'
    if (named.record === undefined) return 'Site Owner Default record'
  }
  const type = named?.step === 'contenthash' ? named.record ?? record : record
  const key = type === undefined ? undefined : (RECORD_KEYS as Readonly<Partial<Record<RecordType, string>>>)[type]
  return key === undefined ? 'Site Owner Default record' : `its ${key} record`
}

/** The longest path the cross-check's words show whole. */
const SHOWN_PATH = 60

/** What the cross-check found, in words: a difference names the second source and the first path, and what could not be compared says why. */
function crossCheckWords (report: CrossCheckReport | undefined, installed: InstalledRows): CrossCheckWords | undefined {
  if (report === undefined) return undefined
  if (report.with === undefined) return { text: 'No second source to compare with', tone: 'muted' }
  const source = rowNameOf(report.with, installed)
  const [first, ...more] = report.differed
  if (first !== undefined) {
    const path = first.path.length > SHOWN_PATH ? `${first.path.slice(0, SHOWN_PATH - 1)}…` : first.path
    return { text: `${source} sent different bytes for ${path}${more.length === 0 ? '' : ` and ${String(more.length)} more`}`, tone: 'danger' }
  }
  if (report.compared === 0) return { text: report.failed === undefined ? `Not checked against ${source} yet` : `Could not check against ${source}: ${report.failed}`, tone: 'muted' }
  return { text: `Checked against ${source}: ${String(report.compared)} ${report.compared === 1 ? 'file' : 'files'} the same${report.failed === undefined ? '' : ` (${report.failed})`}`, tone: 'ok' }
}

/** Where a page came from, built from the row that served it; undefined when the mount names none. */
function loadedFromOf (provenance: SiteProvenance, installed: InstalledRows): LoadedFrom | undefined {
  const served = provenance.servedFrom
  if (served?.source === undefined || served.checks === undefined) return undefined
  const checks = provenance.ddoc.status === 'failed' ? { ...CHECK_WORDS[served.checks], tone: 'danger' as const } : CHECK_WORDS[served.checks]
  const label = rowLabel(served.source, installed, serverOf(provenance)?.host)
  const because = served.reason === undefined ? '' : `, because ${served.reason}`
  const failures = served.failed ?? []
  const crossChecked = crossCheckWords(provenance.crossCheck, installed)
  return {
    row: served.source,
    name: label,
    text: `${label} · ${checks.words}${because}`,
    tone: checks.tone,
    record: recordWords(provenance, served.record),
    failed: failures.map((failure) => failureLine(failure, installed)),
    faulty: failures.filter((failure) => failure.sourceFault).map((failure) => failureLine(failure, installed)),
    ...(served.reason !== undefined && { choice: 'chosen' as const }),
    ...(served.via !== undefined && { via: { row: served.via.id, name: served.via.name } }),
    ...(served.checkedBy !== undefined && { checkedBy: { row: served.checkedBy.id, name: served.checkedBy.name } }),
    ...(crossChecked !== undefined && { crossCheck: crossChecked })
  }
}

/** The failed lines beyond which the popover's rows stop: the rest stay on `LoadedFrom.failed`. */
const FAILURE_ROWS = 4

function loadedFromRows (loaded: LoadedFrom): EvidenceRow[] {
  const [first, ...rest] = loaded.failed
  return [
    { term: 'Loaded from', value: loaded.text },
    { term: 'Record', value: loaded.record },
    ...(first === undefined ? [] : [{ term: 'Tried first', value: first }]),
    ...rest.slice(0, FAILURE_ROWS - 1).map((value) => ({ term: 'Then tried', value })),
    ...(loaded.crossCheck === undefined ? [] : [{ term: 'Cross-check', value: loaded.crossCheck.text }])
  ]
}

/** The installed source that said it followed a hop of the chain, when one did: where the content is then is its word. */
function sourceOfHop (steps: readonly PointerStep[]): string | undefined {
  for (const step of steps) if ((step.step === 'ipns-record' || step.step === 'dnslink') && step.viaSource !== undefined) return step.viaSource
  return undefined
}

function liveLine (provenance: SiteProvenance, now: number): string {
  const named = provenance.pointers[0]
  const viaDns = provenance.pointers.find((step) => step.step === 'dnslink')
  const term = named?.step === 'contenthash' && named.provenance.via === 'address' ? 'Address' : 'Name'
  const sourced = sourceOfHop(provenance.pointers)
  if (sourced !== undefined) return `${term} not verified: ${sourced} says where it leads, and Orivon did not check`
  if (viaDns !== undefined) return `${term} not verified: it points through DNS (${viaDns.domain})`
  if (named?.step === 'contenthash' && named.provenance.via === 'address') {
    const viaFeed = provenance.pointers.some((step) => step.step === 'swarm-feed')
    const how = named.pointer.kind === 'ipns-key' ? 'names a key whose signed record was checked' : viaFeed ? 'names a feed whose signed update was checked' : "is the content's own hash"
    return `Address verified: it ${how}, ${ago(now - provenance.mountedAt)}`
  }
  if (named?.step === 'contenthash' && named.provenance.via === 'integration') {
    const { provider, proven, block } = named.provenance
    const at = block === undefined ? '' : ` at block ${blockNumber(block)}`
    return proven ? `Name verified: ${provider} said it proved this${at}, ${ago(now - provenance.mountedAt)}` : `Name not verified: ${provider} said so${at}, and cannot prove its answers, ${ago(now - provenance.mountedAt)}`
  }
  if (named?.step !== 'contenthash' || named.provenance.via !== 'chain') return 'Name from a test fixture, not verified'
  const { answeredBy, block } = named.provenance
  if (!answeredBy.proven) return `Name not verified: ${answeredBy.provider} said so at block ${blockNumber(block)}, and cannot prove its answers, ${ago(now - provenance.mountedAt)}`
  return `Name verified by ${answeredBy.provider} at block ${blockNumber(block)}, ${ago(now - provenance.mountedAt)}`
}

/** What a carried resolver's word is said by, as a held question, a name line, a pin and an offered update all say it: the nodes its reads went through for a word it did not prove (the rows main holds for them, once each), else the resolver by the build's name, never an installed one's. */
export function carriedWords (said: { readonly provider: string, readonly proven: boolean, readonly provedBy?: readonly string[] | undefined }, nodeRowOf: NodeRowOf): { readonly name: string, readonly throughNodes: boolean } {
  const nodes = new Set<string>()
  if (!said.proven) for (const handle of said.provedBy ?? []) { const found = nodeRowOf(handle); if (found !== undefined) nodes.add(found.name) }
  return nodes.size > 0 ? { name: [...nodes].join(' and '), throughNodes: true } : { name: carriedResolverName(said.provider), throughNodes: false }
}

/** A name resolver as a pin or an offered update records it (`ContentAddress.resolver`). */
type RecordedResolver = NonNullable<ContentAddress['resolver']>

/** The row of the registry whose id a pin records, as the person's name resolvers hold it now, and whether it is of a package the build itself carries; undefined for a row the browser no longer holds. */
export type HeldRowOf = (row: string) => (ResolverRow & { readonly carried: boolean }) | undefined

/**
 * What a name resolver a pin or an offer records is said by: as `carriedWords` says it when the row it records is of a package the build itself carries, and as it was recorded for any other, an installed
 * resolver's name never passing for one of the build's, whether the row is still held or not.
 */
export function recordedResolverName (said: RecordedResolver, heldRowOf: HeldRowOf, nodeRowOf: NodeRowOf): string {
  const held = said.row === undefined ? undefined : heldRowOf(said.row)
  return held?.carried === true ? carriedWords(said, nodeRowOf).name : said.provider
}

/**
 * The row a pinned page is held to, as the live path holds a page to the row of the mount (`resolvedBy`): the row the pin records, by the name it has now, so that what the Web3 Score providers rate it at limits the page.
 * A row the browser no longer holds, and a pin that records none, is a name resolver nobody can check: the page is held as one whose reply main could not tie to a row (`UNREPLIED_ROW`), never as one nobody rated.
 */
function pinnedResolverRow (resolver: RecordedResolver, heldRowOf: HeldRowOf): ResolverRow {
  const held = resolver.row === undefined ? undefined : heldRowOf(resolver.row)
  return held === undefined ? { row: UNREPLIED_ROW, name: resolver.row === undefined ? UNCHECKED_RESOLVER : FORGOTTEN_RESOLVER } : { row: held.row, name: held.name }
}

/** `provenance` with a carried resolver's first hop worded by `carriedWords`; the same object for any other. */
function wordedAsCarried (provenance: SiteProvenance, carriedRow: (handle: string) => boolean, nodeRowOf: NodeRowOf): SiteProvenance {
  if (provenance.nameRow === undefined || !carriedRow(provenance.nameRow)) return provenance
  return { ...provenance, pointers: provenance.pointers.map((step) => step.step === 'contenthash' && step.provenance.via === 'integration' ? { ...step, provenance: { ...step.provenance, provider: carriedWords(step.provenance, nodeRowOf).name } } : step) }
}

/** `kept`: the verifier could not be asked now, so `provenance` is the last time it was. `carriedRow`: whether the name resolver behind a handle is of a package the build itself carries. */
export function liveNameEvidence (verified: SiteProvenance, now: number, endpointNames: EndpointNames = {}, kept = false, installed: InstalledRows = {}, rowOf: ResolverRowOf = () => undefined, nodeRowOf: NodeRowOf = () => undefined, carriedRow: (handle: string) => boolean = () => false): NameEvidence {
  const provenance = wordedAsCarried(verified, carriedRow, nodeRowOf)
  const loaded = loadedFromOf(provenance, installed)
  const rows = [
    ...provenance.pointers.map((step) => stepRow(step, provenance.pointers.some((p) => p.step === 'swarm-feed'))),
    ...(provenance.root === undefined ? [] : [{ term: 'Content', value: shortId(rootId(provenance.root)) }]),
    ...(loaded === undefined ? [] : loadedFromRows(loaded)),
    { term: 'Checked', value: ago(now - provenance.mountedAt) },
    ...(kept ? [{ term: 'Now', value: 'It could not be checked again just now, so this is the last check.' }] : [])
  ]
  const reportRefused = refusedReport(provenance)
  if (reportRefused !== undefined) rows.push({ term: 'Report refused', value: `${loaded?.name ?? 'The source'}: ${reportRefused}` })
  const refused = provenance.ddoc.refusals
  if (refused.length > 0) {
    const sources = [...new Set(refused.map((r) => sourceName(r.source, endpointNames)))].join(', ')
    rows.push({ term: 'Refused', value: `${String(refused.length)} response(s) from ${sources} failed their check and were not used` })
  }
  const nameProven = pointerChainVerdict(provenance.pointers).verified
  const provedBy = nodeRowsOf(nodeHandlesOf(provenance.pointers), nodeRowOf)
  return {
    content: contentOf(provenance, nameProven),
    loadedFrom: loaded,
    ...(provedBy === undefined ? {} : { provedBy }),
    ...(namesNoReader(provenance.pointers) ? { readersUnnamed: true as const } : {}),
    ...(provenance.nameRow === undefined ? {} : { resolvedBy: provenance.nameRow === UNREPLIED_ROW ? { row: UNREPLIED_ROW, name: UNCHECKED_RESOLVER } : rowOf(provenance.nameRow) ?? { row: provenance.nameRow, name: FORGOTTEN_RESOLVER } }),
    plainHttp: serverOf(provenance)?.scheme === 'http',
    candidates: provenance.rows ?? [],
    ...(provenance.recordTypes !== undefined && { recordTypes: provenance.recordTypes }),
    nameProven,
    line: liveLine(provenance, now),
    rows
  }
}

/**
 * `address`: the origin is an address such as `ipfs://`, whose pin records no block because none was needed. A pin that records a name resolver holds the page to that row's rating, read now through `heldRowOf`
 * (`resolvedBy`), as the live mount of the name does.
 */
export function pinnedNameEvidence (content: ContentAddress, address: boolean, nodeRowOf: NodeRowOf = () => undefined, heldRowOf: HeldRowOf = () => undefined): NameEvidence {
  const term = address ? 'Address' : 'Name'
  const node = content.answeredBy ?? HELIOS
  const resolver = content.resolver === undefined ? undefined : { ...content.resolver, provider: recordedResolverName(content.resolver, heldRowOf, nodeRowOf) }
  const provedBy = nodeRowsOf(resolver !== undefined ? resolver.provedBy ?? [] : content.answeredBy === undefined ? [] : [content.answeredBy.id], nodeRowOf)
  const unprovenBy = resolver !== undefined ? (resolver.proven ? undefined : resolver.provider) : node.proven ? undefined : node.provider
  const kept = ' when it was kept offline'
  const said = resolver === undefined ? nodeWords(node, content.block, kept) : `${resolverWords({ provider: resolver.provider, proven: resolver.proven, block: content.block })}${kept}`
  const name = unprovenBy !== undefined
    ? said
    : !content.pointersVerified
      ? 'Through a DNSLink, which anyone on the network path could forge'
      : address
        ? content.via === 'ipns-key' ? 'A key whose signed record named the content when it was kept offline' : "The address is the content's own hash"
        : content.block === undefined && resolver === undefined ? 'A test fixture when it was kept offline, not proven' : said
  return {
    content: { source: 'pinned', cid: content.cid, pointersVerified: content.pointersVerified, ...(unprovenBy === undefined ? {} : { unprovenBy }) },
    loadedFrom: undefined,
    ...(content.resolver === undefined ? {} : { resolvedBy: pinnedResolverRow(content.resolver, heldRowOf) }),
    ...(provedBy === undefined ? {} : { provedBy }),
    nameProven: content.pointersVerified,
    line: `Kept offline from the content its ${term.toLowerCase()} pointed to. ${name}`,
    rows: [{ term: 'Kept offline from', value: shortId(content.cid) }, { term, value: name }]
  }
}

/**
 * The evidence for the bytes this tab shows: the pin's when an installed app
 * is served from it, else the verifier's current mount, else the pin's, and
 * otherwise why nothing is known (`unanswered`, the light client's state).
 */
export function chooseNameEvidence (
  pinned: ContentAddress | undefined,
  servedFromCache: boolean,
  live: SiteProvenance | null,
  unanswered: string,
  now: number,
  address: boolean,
  endpointNames: EndpointNames = {},
  keptLive = false,
  installed: InstalledRows = {},
  rowOf: ResolverRowOf = () => undefined,
  nodeRowOf: NodeRowOf = () => undefined,
  carriedRow: (handle: string) => boolean = () => false,
  heldRowOf: HeldRowOf = () => undefined
): NameEvidence {
  if (pinned !== undefined && (servedFromCache || live === null)) return pinnedNameEvidence(pinned, address, nodeRowOf, heldRowOf)
  if (live !== null) return liveNameEvidence(live, now, endpointNames, keptLive, installed, rowOf, nodeRowOf, carriedRow)
  const term = address ? 'Address' : 'Name'
  return { content: undefined, loadedFrom: undefined, nameProven: false, line: `${term} not verified. ${unanswered}`, rows: [{ term, value: `Not verified. ${unanswered}` }] }
}
