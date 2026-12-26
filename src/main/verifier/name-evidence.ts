// The protocol part of the site-info popover: how a name or an address
// led to its content, in words, and the content evidence
// the Website level is judged from. For a page served live by the verifier,
// or an app installed from a name or an address and served from its pin.

import { contentCid } from '../../broker/policy/pin.js'
import type { ContentAddress } from '../../broker/policy/pin.js'
import { pointerChainVerdict } from '../../protocols/resolution/pointer-chain.js'
import { shortDnslinkValue } from '../../protocols/resolution/pointer-text.js'
import { loadedUnderOf } from '../../protocols/resolution/loaded-under.js'
import { nameOf, readerChecks } from '../../standards/record-reading.js'
import { followedVersion, rootId } from '../../protocols/resolution/records.js'
import type { AnsweredBy, ContentPointer, PointerStep, Provenance, RecordType, SourceFailure } from '../../protocols/resolution/records.js'
import { CHECK_WORDS, rowNameOf } from '../../protocols/resolution/load-order.js'
import type { InstalledRows } from '../../protocols/resolution/load-order.js'
import { RECORD_KEYS } from '../../protocols/resolution/record-keys.js'
import type { ContentEvidence } from '../../trust/website-level.js'
import type { GivenUnder } from '../../broker/grants/code-grant-storage.js'
import { UNREPLIED_ROW } from '../../protocols/verifier-host/protocol.js'
import type { CrossCheckReport, SiteProvenance } from '../../protocols/verifier-host/protocol.js'
import { contentOf, refusedReport, serverOf } from './content-evidence.js'
import { namesKey } from './content-address.js'
import { ago } from './status-view.js'
import { FORGOTTEN_RESOLVER, UNCHECKED_RESOLVER, carriedWords, nameOfRecorded, nodeRowsOf, pinnedReaderRow, pinnedResolverRow } from './resolver-rows.js'
import type { Carried, HeldRowOf, NodeRowOf, ResolverRow, ResolverRowOf } from './resolver-rows.js'
export { FORGOTTEN_NODE, FORGOTTEN_RESOLVER, UNCHECKED_RESOLVER, carriedWords, nodeRowsOf, recordedResolverName } from './resolver-rows.js'
export type { Carried, HeldRowOf, NodeRowOf, ResolverRow, ResolverRowOf } from './resolver-rows.js'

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
  /** The source and what stands behind its bytes, as "<source> · verified". */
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
   * The rows of the chain nodes whose answers the record was read from, or that a name resolver's own reads went through (each one a row of the person's node order), which hold the page to what they are rated at
   * as the resolver's row does: a page is never shown above the level of the node that proved its name. A node main no longer holds is named `FORGOTTEN_NODE`, never left out. Absent when no node answered.
   */
  readonly provedBy?: readonly ResolverRow[]
  /** The installed reader whose word is the CID of the key the name leads to (`ServedFrom.keyedBy`, or a pin's `reader`): the page rests on it as on the name resolver, so what it is rated at holds the page. A reader main no longer holds is named `FORGOTTEN_READER`, never left out. */
  readonly readBy?: ResolverRow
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
  /** Present when the name's own record was proven and names a key: what the key holds now is the word of `readBy`, which checks the signature of the key's record. `nameProven` stays false, since nothing here saw that check. */
  readonly keyProven?: true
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

/** What a node said about a name and how much that proves, in the words the popover and the pin share. A pin kept before its node was recorded (`node` undefined) reads as proven and names none. */
function nodeWords (node: AnsweredBy | undefined, block: number | undefined, tail = ''): string {
  const at = block === undefined ? '' : ` at block ${blockNumber(block)}`
  if (node === undefined) return `Proven${at}${tail}`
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

/** How an address of content says what it names: content of a type only a block-hashing reader checks is the content's own hash; any other content is named by its own identifier, which the source reports. */
function contentWords (type: string): string {
  if (readerChecks(type)) return "is the content's own hash"
  const name = nameOf(type)
  return name === undefined ? 'names content by its own identifier' : `names content by its own identifier (${name})`
}

/** What an address of content that stays the same while its content moves (a feed) says it names: the content its reader followed to the latest version it found, never the content's own hash and never the newest version there is (no source can prove a feed's freshness). */
export const FOLLOWED_WORDS = 'names content its reader followed to the latest version it found'

/** How an address of content says what it names: as followed content when its source followed it to a version of its own (`followedVersion`), else by what its type is read by (`contentWords`). */
const namedWords = (type: string, followed: boolean): string => followed ? FOLLOWED_WORDS : contentWords(type)

/** What a typed address itself establishes, as the words that follow "The address" (the row's value) and "Address verified: it" (the line). `followed`: its source followed the content to a version of its own, so the address is not the content's hash. */
function addressWords (pointer: ContentPointer, followed: boolean): string {
  switch (pointer.kind) {
    case 'content': return namedWords(pointer.type, followed)
    case 'key': return 'is a key; the content is whatever its signed record names'
    case 'dnslink': return 'is a DNS name, followed through DNSLink'
    case 'url': return `names a web server (${new URL(pointer.url).host}), which nothing proves`
    case 'web3': return 'names a contract that serves a site through web3://'
    case 'ddoc-root': return 'names a DDOC bundle, by its hash'
    case 'link': return 'is a link, which is shown and never loaded'
    case 'unsupported': return `names ${pointer.protocol} content, which this build cannot load`
  }
}

const addressLine = (pointer: ContentPointer, followed: boolean): string => `The address ${addressWords(pointer, followed)}`

function stepRow (step: PointerStep, followed: boolean): EvidenceRow {
  switch (step.step) {
    case 'contenthash': return step.provenance.via === 'address' ? { term: 'Address', value: addressLine(step.pointer, followed) } : { term: 'Name', value: provenLine(step.provenance) }
    case 'dnslink': return { term: 'DNSLink', value: step.viaSource === undefined ? `Via DNS: ${step.domain}, which anyone on the network path could forge` : `${step.viaSource} says it followed the DNS name ${step.domain}, which Orivon did not check` }
  }
}

/** The name a source goes by in the popover: an address a person would not recognise (a node's own, on loopback) is named by what it is, and any other source by itself. */
function sourceName (source: string, endpointNames: EndpointNames): string {
  return endpointNames[source] ?? source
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
  // The reader of a key's CID stays named as the one whose rating limits the page, and no longer as the one whose CID a provider is asked about.
  if (served?.keyedBy !== undefined) {
    const { keyedBy, ...rest } = served
    return { ...provenance, servedFrom: { ...rest, checkedBy: keyedBy } }
  }
  return served?.checkedBy === undefined || served.checks !== 'verified' ? provenance : { ...provenance, servedFrom: { ...served, checks: 'unchecked' } }
}

/** A source by the name the Settings table gives its row, and for a web server also the host its record gave. `installed` names the rows installed integrations brought. */
function rowLabel (row: string, installed: InstalledRows, host?: string): string {
  const name = rowNameOf(row, installed)
  return (row === 'https' || row === 'http') && host !== undefined ? `${name} (${host})` : name
}

export function failureLine (failure: SourceFailure, installed: InstalledRows): string {
  const label = rowLabel(failure.source, installed)
  return failure.sourceFault ? `${label} sent data that failed its check` : `${label} could not load it: ${failure.message}`
}

/** The record a mount loaded: the owner's own, one of the name's text records by its key, or one value of a DNS name's DNSLink. */
export function recordWords (provenance: SiteProvenance, record: RecordType | undefined): string {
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

export function loadedFromRows (loaded: LoadedFrom): EvidenceRow[] {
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
  for (const step of steps) if (step.step === 'dnslink' && step.viaSource !== undefined) return step.viaSource
  return undefined
}

function liveLine (provenance: SiteProvenance, now: number): string {
  const named = provenance.pointers[0]
  const viaDns = provenance.pointers.find((step) => step.step === 'dnslink')
  const term = named?.step === 'contenthash' && named.provenance.via === 'address' ? 'Address' : 'Name'
  const followed = followedVersion(provenance.root, provenance.version) !== undefined
  const sourced = sourceOfHop(provenance.pointers)
  if (sourced !== undefined) return `${term} not verified: ${sourced} says where it leads, and Orivon did not check`
  // A record that already holds the value its DNS name published has no hop of its own for that read.
  const dns = viaDns?.domain ?? (named?.step === 'contenthash' && named.pointer.kind === 'dnslink' && named.pointer.target !== undefined ? named.pointer.domain : undefined)
  if (dns !== undefined) return `${term} not verified: it points through DNS (${dns})`
  // A key's latest value is what a reader said: however well the name's own record was proven, that hop was not.
  if (namesKey(provenance) && pointerChainVerdict(provenance.pointers).verified) {
    const reader = (provenance.servedFrom?.keyedBy ?? provenance.servedFrom?.checkedBy)?.name ?? 'its source'
    return `${term} not verified: ${reader} says what its key names, and Orivon did not check`
  }
  if (named?.step === 'contenthash' && named.provenance.via === 'address') {
    return `Address verified: it ${addressWords(named.pointer, followed)}, ${ago(now - provenance.mountedAt)}`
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

/** `provenance` with a carried resolver's first hop worded by `carriedWords`; the same object for any other. */
function wordedAsCarried (provenance: SiteProvenance, carriedRow: (handle: string) => Carried, nodeRowOf: NodeRowOf): SiteProvenance {
  const carried = provenance.nameRow === undefined ? false : carriedRow(provenance.nameRow)
  if (carried === false) return provenance
  return { ...provenance, pointers: provenance.pointers.map((step) => step.step === 'contenthash' && step.provenance.via === 'integration' ? { ...step, provenance: { ...step.provenance, provider: carriedWords(step.provenance, carried, nodeRowOf).name } } : step) }
}

/** `kept`: the verifier could not be asked now, so `provenance` is the last time it was. `carriedRow`: whether the name resolver behind a handle is of a package the build itself carries. */
export function liveNameEvidence (verified: SiteProvenance, now: number, endpointNames: EndpointNames = {}, kept = false, installed: InstalledRows = {}, rowOf: ResolverRowOf = () => undefined, nodeRowOf: NodeRowOf = () => undefined, carriedRow: (handle: string) => Carried = () => false): NameEvidence {
  const provenance = wordedAsCarried(verified, carriedRow, nodeRowOf)
  const loaded = loadedFromOf(provenance, installed)
  const followed = followedVersion(provenance.root, provenance.version) !== undefined
  const rows = [
    ...provenance.pointers.map((step) => stepRow(step, followed)),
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
  const chainProven = pointerChainVerdict(provenance.pointers).verified
  const nameProven = !namesKey(provenance) && chainProven
  const provedBy = nodeRowsOf(nodeHandlesOf(provenance.pointers), nodeRowOf)
  return {
    content: contentOf(provenance, nameProven),
    loadedFrom: loaded,
    ...(provedBy === undefined ? {} : { provedBy }),
    ...(namesNoReader(provenance.pointers) ? { readersUnnamed: true as const } : {}),
    ...(provenance.servedFrom?.keyedBy === undefined ? {} : { readBy: { row: provenance.servedFrom.keyedBy.id, name: provenance.servedFrom.keyedBy.name } }),
    ...(provenance.nameRow === undefined ? {} : { resolvedBy: provenance.nameRow === UNREPLIED_ROW ? { row: UNREPLIED_ROW, name: UNCHECKED_RESOLVER } : rowOf(provenance.nameRow) ?? { row: provenance.nameRow, name: FORGOTTEN_RESOLVER } }),
    plainHttp: serverOf(provenance)?.scheme === 'http',
    candidates: provenance.rows ?? [],
    ...(provenance.recordTypes !== undefined && { recordTypes: provenance.recordTypes }),
    nameProven,
    ...(chainProven && !nameProven ? { keyProven: true as const } : {}),
    line: liveLine(provenance, now),
    rows
  }
}

/**
 * `address`: the origin is an address that names its content outright, whose pin records no block because none was needed. A pin that records a name resolver holds the page to that row's rating, read now through `heldRowOf`
 * (`resolvedBy`), as the live mount of the name does. A pin of content its reader followed to a version of its own (`ContentAddress.followed`) records the address's id, which names no content, so the evidence says
 * so (`CidEvidence.followed`) and the page is known by the hash of the bundle the pin kept.
 */
export function pinnedNameEvidence (content: ContentAddress, address: boolean, nodeRowOf: NodeRowOf = () => undefined, heldRowOf: HeldRowOf = () => undefined, installed: InstalledRows = {}): NameEvidence {
  const term = address ? 'Address' : 'Name'
  const node = content.answeredBy
  // The row is read once: it is the registry as it is now, and the words and the cap must come from the same reading.
  const held = content.resolver?.row === undefined ? undefined : heldRowOf(content.resolver.row)
  const resolver = content.resolver === undefined ? undefined : { ...content.resolver, provider: nameOfRecorded(content.resolver, held, nodeRowOf) }
  const provedBy = nodeRowsOf(resolver !== undefined ? resolver.provedBy ?? [] : content.answeredBy === undefined ? [] : [content.answeredBy.id], nodeRowOf)
  const unprovenBy = resolver !== undefined ? (resolver.proven ? undefined : resolver.provider) : node === undefined || node.proven ? undefined : node.provider
  // A kept key's value is the word of the reader that read it, which the Website level says in place of a DNSLink's.
  const keyedBy = content.via === 'key' && !content.pointersVerified ? (content.reader === undefined ? 'a reader' : pinnedReaderRow(content.reader, installed).name) : undefined
  const kept = ' when it was kept offline'
  const said = resolver === undefined ? nodeWords(node, content.block, kept) : `${resolverWords({ provider: resolver.provider, proven: resolver.proven, block: content.block })}${kept}`
  const name = unprovenBy !== undefined
    ? said
    : !content.pointersVerified
      ? content.via === 'key' ? "Through a key whose latest value only a reader said, which nothing here checked" : 'Through a DNSLink, which anyone on the network path could forge'
      : address
        ? content.via === 'key' ? 'A key whose signed record named the content when it was kept offline' : content.followed === true ? `The address ${FOLLOWED_WORDS} when it was kept offline` : "The address is the content's own hash"
        : content.block === undefined && resolver === undefined ? 'A test fixture when it was kept offline, not proven' : said
  return {
    content: { source: 'pinned', cid: contentCid(content), pointersVerified: content.pointersVerified, ...(unprovenBy === undefined ? {} : { unprovenBy }), ...(content.followed === true ? { followed: true as const } : {}), ...(keyedBy === undefined ? {} : { keyedBy }) },
    loadedFrom: undefined,
    ...(content.resolver === undefined ? {} : { resolvedBy: pinnedResolverRow(content.resolver, held) }),
    ...(content.reader === undefined ? {} : { readBy: pinnedReaderRow(content.reader, installed) }),
    ...(provedBy === undefined ? {} : { provedBy }),
    nameProven: content.pointersVerified,
    line: `Kept offline from the content its ${term.toLowerCase()} pointed to. ${name}`,
    rows: [{ term: 'Kept offline from', value: shortId(contentCid(content)) }, { term, value: name }]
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
  carriedRow: (handle: string) => Carried = () => false,
  heldRowOf: HeldRowOf = () => undefined
): NameEvidence {
  if (pinned !== undefined && (servedFromCache || live === null)) return pinnedNameEvidence(pinned, address, nodeRowOf, heldRowOf, installed)
  if (live !== null) return liveNameEvidence(live, now, endpointNames, keptLive, installed, rowOf, nodeRowOf, carriedRow)
  const term = address ? 'Address' : 'Name'
  return { content: undefined, loadedFrom: undefined, nameProven: false, line: `${term} not verified. ${unanswered}`, rows: [{ term, value: `Not verified. ${unanswered}` }] }
}
