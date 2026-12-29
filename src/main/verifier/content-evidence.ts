// What content a mount is known by, as the verifier read it: the CID a reader hashed every block of, a DDOC hash tree, the identity a source reported and the record allows, the contract an integration
// read, or only the web server the record named (`ContentEvidence`). Pure; `name-evidence.ts` makes the whole evidence of a name from it.
import { pointerChainVerdict } from '../../protocols/resolution/pointer-chain.js'
import { provenFirstResolver, unprovenFirstHop } from '../../protocols/resolution/loaded-under.js'
import { recordTypeOf } from '../../protocols/resolution/walk.js'
import { readPointerOf, recordAddressOf } from '../../protocols/resolution/record-address.js'
import { followedVersion } from '../../protocols/resolution/records.js'
import { canonicalContentId } from '../../standards/content-id.js'
import { checkReport } from '../../standards/record-identity.js'
import type { ReportCheck } from '../../standards/record-identity.js'
import type { SiteProvenance } from '../../protocols/verifier-host/protocol.js'
import type { CidEvidence, ContentEvidence, IdentityEvidence } from '../../trust/website-level.js'
import { namesKey } from './content-address.js'

/** The web server a mount's record named, when it is one. */
export function serverOf (provenance: SiteProvenance): { host: string, scheme: 'https' | 'http' } | undefined {
  for (const step of provenance.pointers) {
    if (step.step === 'contenthash' && step.pointer.kind === 'url' && (step.pointer.scheme === 'https' || step.pointer.scheme === 'http') && URL.canParse(step.pointer.url)) return { host: new URL(step.pointer.url).host, scheme: step.pointer.scheme }
  }
  return undefined
}

/** The evidence a server alone gives: where the record sent the page, with nothing tying its files to the name. */
function serverEvidence (provenance: SiteProvenance): ContentEvidence | undefined {
  const server = serverOf(provenance)
  return server === undefined ? undefined : { source: 'live', server: server.host, protected: server.scheme === 'https' }
}

/** The node or the installed name resolver that said where the name points without proving it, when the first hop came from one. */
const unprovenNode = (provenance: SiteProvenance): string | undefined => unprovenFirstHop(provenance.pointers)

/** Why the identity the source reported is not one the record allows, checked here as the host checked it (`../../standards/record-identity.ts`); undefined when it is. */
function reportCheck (provenance: SiteProvenance): ReportCheck | undefined {
  const first = provenance.pointers[0]
  if (first?.step !== 'contenthash') return undefined
  const type = recordTypeOf({ type: first.record ?? 'contenthash', pointer: first.pointer })
  if (type === undefined) return undefined
  const read = readPointerOf(type, first.pointer, provenance.pointers)
  return checkReport(type, { pointer: read.pointer }, provenance.root, read.followed)
}

export function refusedReport (provenance: SiteProvenance): string | undefined {
  const check = reportCheck(provenance)
  return check === undefined || check.ok ? undefined : check.reason
}

/** The file of a mount the browser refused as failing its check, when one was: the page is then no higher than Level 1, whatever read it and however it is known (`website-level.ts`). */
const failedOf = (provenance: SiteProvenance): { readonly failedResource?: string } => provenance.ddoc.status === 'failed' ? { failedResource: provenance.ddoc.resource } : {}

/** A contract a name's `web3` record names, read by the integration that serves web3:// addresses: filed under the subject that integration's own page of the same contract has (`protocol-evidence.ts`; `DESIGN.md`). */
function contractEvidence (provenance: SiteProvenance): ContentEvidence | undefined {
  const first = provenance.pointers[0]
  const via = provenance.servedFrom?.via
  if (first?.step !== 'contenthash' || first.pointer.kind !== 'web3' || via === undefined) return undefined
  const identity = provenance.root !== undefined && 'identity' in provenance.root ? provenance.root.identity : undefined
  const named = recordAddressOf({ type: first.record ?? 'contenthash', pointer: first.pointer })
  if (named === undefined || via.scheme === undefined || via.spelling === undefined || !named.spelledAs(via.spelling) || identity === undefined || !named.identifies(identity)) return undefined
  return { source: 'live', address: `${via.scheme}://${via.spelling}`, integration: via.name, identity, ...failedOf(provenance) }
}

/**
 * The CID an installed reader hashed every block of and reported (`cid:<cid>`), when the walk marked its answer `verified` and named the reader, so that what the reader is rated at limits the page
 * and a provider may assess the CID: the reader's word is the check, as a pin's CID is the answer of the resolver it records. A name that leads to a key (`keyedBy`) is the reader's word for the key's
 * value as well, which is then no pointer of this chain: the name's pointers are not verified. Undefined for a report nothing marked `verified`, one that names no reader, and one whose identity
 * the record does not fix, which a source claims and no provider may be asked about.
 * An address whose reader followed the content to a version of its own (`followedVersion`: a feed, whose identity stays the same through every update) is known by that version, the hash of the content read now,
 * and never by the identity, which names a pointer: a score filed under one update is then no score of the next. A version that is no content id names no content a provider could be asked about (`followed`).
 */
function readersCid (provenance: SiteProvenance, identity: string, check: ReportCheck | undefined): { readonly cid: string, readonly keyedBy?: string, readonly followed?: true } | undefined {
  const served = provenance.servedFrom
  const keyed = namesKey(provenance)
  // A key's CID is the reader's word and no check of the bytes, so the walk names the reader beside an `unchecked` answer (`ServedFrom.keyedBy`); any other CID is the reader's check, named beside a `verified` one.
  const reader = keyed ? served?.keyedBy : served?.checks === 'verified' ? served.checkedBy : undefined
  if (reader === undefined || check?.ok !== true || !(check.fixed || keyed) || !identity.startsWith('cid:')) return undefined
  const named = identity.slice('cid:'.length)
  const version = keyed ? undefined : followedVersion(provenance.root, provenance.version)
  if (version === undefined) return { cid: named, ...(keyed ? { keyedBy: reader.name } : {}) }
  const content = canonicalContentId(version)
  return content === undefined ? { cid: named, followed: true } : { cid: content }
}

/**
 * A CID, a DDOC hash tree that was checked, the identity (a form of the record's own type: `arw:`, `btmh:`, `btih:`) a source reported and the record allows, the address of a contract an
 * integration read, or only the web server the record named. A report the record does not allow is no evidence of anything.
 */
export function contentOf (provenance: SiteProvenance, pointersVerified: boolean): ContentEvidence | undefined {
  const contract = contractEvidence(provenance)
  if (contract !== undefined) return refusedReport(provenance) === undefined ? contract : undefined
  const root = provenance.root
  if (root === undefined) return serverEvidence(provenance)
  if (refusedReport(provenance) !== undefined) return undefined
  const unprovenBy = unprovenNode(provenance)
  const provenBy = provenFirstResolver(provenance.pointers)
  const said = { ...(unprovenBy === undefined ? {} : { unprovenBy }), ...(provenBy === undefined ? {} : { provenBy }), ...failedOf(provenance) }
  const check = 'identity' in root ? reportCheck(provenance) : undefined
  const reader = 'identity' in root ? readersCid(provenance, root.identity, check) : undefined
  if ('identity' in root && reader === undefined && !(check?.ok === true && check.fixed)) return serverEvidence(provenance)
  if (reader !== undefined) return { source: 'live', cid: reader.cid, pointersVerified: pointersVerified && reader.keyedBy === undefined, ...(reader.keyedBy === undefined ? {} : { keyedBy: reader.keyedBy }), ...(reader.followed === undefined ? {} : { followed: true as const }), ...said }
  if ('identity' in root) return { source: 'live', identity: root.identity, pointersVerified, ...(followedVersion(root, provenance.version) === undefined ? {} : { followed: true as const }), ...said }
  if (provenance.ddoc.status === 'unchecked') return serverEvidence(provenance)
  return { source: 'live', tree: root.bundleHash, pointersVerified, ...said }
}

/**
 * What a typed address is known by when a reader checked it: the content its own text names (`cid:<cid>`, `arw:<id>`), as a name that leads to the same record is, or the version its reader followed it to when its text names a pointer
 * (`readersCid`), and whether every hop to it was proven.
 * Only for a page the walk marked `verified` and named the reader of, and whose report is the identity the address fixes (the hop of a page the walk checked is that record); the page is then held to the reader's
 * rating (`LoadedFrom.checkedBy`). Undefined for any other page, which a provider is asked about under its address.
 */
export function checkedAddressContent (provenance: SiteProvenance): { readonly content: CidEvidence | IdentityEvidence, readonly pointersVerified: boolean } | undefined {
  const served = provenance.servedFrom
  if (served?.checks !== 'verified' || served.checkedBy === undefined || provenance.root === undefined || !('identity' in provenance.root)) return undefined
  const pointersVerified = pointerChainVerdict(provenance.pointers).verified
  const content = contentOf(provenance, pointersVerified)
  return content === undefined || 'server' in content || 'address' in content || 'tree' in content ? undefined : { content, pointersVerified }
}
