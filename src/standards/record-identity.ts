// What a data source says it loaded, judged against the record it was asked to load and the record type's identifier
// forms (./record-type.ts). The core knows no protocol: a source checks its own bytes and reports an identity, and this
// is the whole of what the core decides about that report, so that no source can lend a site another site's score.
//
// 1. A record that names content by its hash fixes the identity: the report must be that identity, in its canonical spelling.
// 2. Any other report must have one of the record type's forms, so a source reports only its own kind of identity.
// A mutable pointer (an IPNS key, a DNSLink, a Swarm feed) leaves the choice to the source, which rule 1 then does not cover.

import type { ContentIdentity, ContentPointer, ContentRoot, NameRecord, PointerStep, RecordType } from '../protocols/resolution/records.js'
import { matchIdentifier } from './record-type.js'
import type { IdentifierForm } from './record-type.js'
import { recordTypeDefinition } from './record-types/index.js'

/** The record types whose source may report a DDOC bundle: the files are checked against the tree the name's DDOC record names, whichever web server sent them. */
const DDOC_REPORTERS: ReadonlySet<RecordType> = new Set<RecordType>(['https', 'http'])

/** Hops a source followed that it chose: where a name's record leads is then the source's word. */
const MUTABLE_HOPS: ReadonlySet<PointerStep['step']> = new Set<PointerStep['step']>(['ipns-record', 'dnslink', 'swarm-feed'])

export type ReportCheck =
  /** `fixed`: the record named this identity itself, and the report is it. */
  | { readonly ok: true, readonly fixed: boolean }
  | { readonly ok: false, readonly reason: string }

/** The identifier a report stands for, `<prefix>:<value>`; none for a DDOC bundle, which no record type spells as one. */
export function reportedIdentity (report: ContentRoot | ContentIdentity): string | undefined {
  if ('identity' in report) return report.identity
  return report.kind === 'ddoc' ? undefined : `cid:${report.cid}`
}

/** The identity a record names outright, when it names content by its hash and nothing the source followed afterwards could change it. */
export function recordIdentity (pointer: ContentPointer, followed: readonly PointerStep[] = []): string | undefined {
  if (followed.some((step) => MUTABLE_HOPS.has(step.step))) return undefined
  switch (pointer.kind) {
    case 'ipfs': case 'swarm': return `cid:${pointer.cid}`
    case 'arweave': return `arw:${pointer.id}`
    case 'magnet': return pointer.version === 2 ? `btmh:1220${pointer.infohash}` : `btih:${pointer.infohash}`
    case 'ethfs': return `ethfs:${pointer.pointer.slice(2)}`
    case 'ipns-key': case 'dnslink': case 'url': case 'ddoc-root': case 'link': case 'unsupported': return undefined
  }
}

/** The one spelling two identifiers are compared in: hashes in lower case, an Arweave transaction id exactly, since its letters carry case. */
const canonical = (identity: string): string => identity.startsWith('arw:') ? identity : identity.toLowerCase()

/** A reported identity as a refusal quotes it: a source chooses its text, so only the start of a long one is shown. */
const quoted = (identity: string): string => identity.length > 80 ? `${identity.slice(0, 79)}…` : identity

/** The kind of content root each record type's source reports as a CID: an IPFS source reports `ipfs`, a Swarm source `swarm`. */
const ROOT_KIND_OF: Readonly<Partial<Record<RecordType, ContentRoot['kind']>>> = { ipfs: 'ipfs', bzz: 'swarm' }

const formOf = (identity: string, forms: readonly IdentifierForm[]): IdentifierForm | undefined => forms.find((form) => identity.startsWith(`${form.prefix}:`))

/**
 * Whether `report`, what a source of `recordType` said it loaded for the address `name` a person typed, is the identity the address itself names: `name` is the value of an identifier
 * form the record type fixes by the record (a content id), so the address is the content's own hash and a report of any other identity is not what was asked for. `fixed` is false when
 * the address names no identity outright, or the source reported none: nothing then says the bytes are the address's.
 */
export function checkAddressReport (recordType: RecordType, name: string, report: ContentRoot | ContentIdentity | undefined): ReportCheck {
  if (report === undefined || !('identity' in report)) return { ok: true, fixed: false }
  const definition = recordTypeDefinition(recordType)
  if (definition === undefined) return { ok: false, reason: `no source of ${recordType} records may report an identity` }
  const form = matchIdentifier(definition, report.identity)
  if (form === null) return { ok: false, reason: `${quoted(report.identity)} is not an identifier a ${recordType} source may report` }
  const named = `${form.prefix}:${name}`
  if (!form.fixedByRecord || matchIdentifier(definition, named) === null) return { ok: true, fixed: false }
  return canonical(report.identity) === canonical(named) ? { ok: true, fixed: true } : { ok: false, reason: `the address names ${quoted(named)}, and the source reported ${quoted(report.identity)}` }
}

/**
 * Whether `report`, what a source of `recordType` said it loaded for `record`, is one the core accepts. A source that reports nothing
 * vouches for no identity and is accepted as that. `followed` is the hops the source took from the record to its content.
 */
export function checkReport (recordType: RecordType, record: Pick<NameRecord, 'pointer'>, report: ContentRoot | ContentIdentity | undefined, followed: readonly PointerStep[] = []): ReportCheck {
  if (report === undefined) return { ok: true, fixed: false }
  const definition = recordTypeDefinition(recordType)
  if (definition === undefined) return { ok: false, reason: `no source of ${recordType} records may report an identity` }
  const identity = reportedIdentity(report)
  if (identity === undefined) {
    return DDOC_REPORTERS.has(recordType) ? { ok: true, fixed: false } : { ok: false, reason: `a ${recordType} source reported a DDOC bundle, which only a web server's files are checked against` }
  }
  if (!('identity' in report) && ROOT_KIND_OF[recordType] !== report.kind) return { ok: false, reason: `a ${recordType} source reported ${report.kind} content` }
  if (matchIdentifier(definition, identity) === null) return { ok: false, reason: `${quoted(identity)} is not an identifier a ${recordType} source may report` }
  const named = recordIdentity(record.pointer, followed)
  if (named === undefined || formOf(named, definition.identifierForms)?.fixedByRecord !== true) return { ok: true, fixed: false }
  return canonical(identity) === canonical(named) ? { ok: true, fixed: true } : { ok: false, reason: `the record names ${named}, and the source reported ${quoted(identity)}` }
}
