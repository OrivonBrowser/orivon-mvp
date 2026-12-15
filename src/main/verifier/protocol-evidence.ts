// What the site info says of a page an integration served for a scheme it claims: the integration that served it and the address, never a level.
// The bytes are the integration's word, so the level comes from the Web3 Score of the integration (`protocol-trust.ts`) and of the address. A typed address
// the walk says a row checked against the address (`ServedFrom.checkedBy`) is shown as verified by that row's word, which the page's trust is limited by, and when the address names a content id
// outright, that page is known by the id (`checkedAddressContent`), as the page of a name leading to the same record is. A typed DNS name loads as one of the DNSLink values it publishes, and then
// the evidence names the value that loaded and the ones tried first, as it does for a name. An address whose mount followed the content to a version of its own (a feed: `SiteProvenance.version`) says so in the
// words a kept copy of a typed address uses, since what it names is never the content's own hash, and what the reader checked is the version it found, never bytes the address fixes; a page a reader checked is known by that
// version, the hash of the content read now, and never by the address (`content-evidence.ts`).
import { CHECK_WORDS } from '../../protocols/resolution/load-order.js'
import type { InstalledRows } from '../../protocols/resolution/load-order.js'
import { followedVersion } from '../../protocols/resolution/records.js'
import type { SiteProvenance } from '../../protocols/verifier-host/protocol.js'
import type { ServingIntegration } from './document-loads.js'
import { checkedAddressContent } from './content-evidence.js'
import { FOLLOWED_WORDS, failureLine, loadedFromRows, recordWords } from './name-evidence.js'
import type { LoadedFrom, NameEvidence } from './name-evidence.js'
import { ago } from './status-view.js'

/** The page an integration served: the scheme it claims, the name in its own spelling, and the integration by the name the person reads it under; `mountedBy`, the integration whose row made the mount, when that is not the one that served the document. */
export interface ServedPage {
  readonly scheme: string
  readonly name: string
  readonly integration: string
  readonly mountedBy?: string
}

/** What a mount through a claimed scheme's row reports: its identity when the row gave one. */
function identityOf (provenance: SiteProvenance): string | undefined {
  return provenance.root !== undefined && 'identity' in provenance.root ? provenance.root.identity : undefined
}

/**
 * What a mount says, read for a document an integration served: the mount's own when that integration made it, and for a document another row served (the scheme
 * is served by a different row now) the document's integration, with none of the mount's identity and none of its check, since the mount belongs to the row that made it. A check the mount failed is kept: a page
 * any of whose files failed its check is never shown above Level 1, and the document's other files may still come from the mount. The sources the mount's walk passed over (`ServedFrom.failed`) are kept too, as they check
 * nothing: a typed DNS name's evidence says which of its values were tried first, and the walk of a name reads them through rows that are never the one that served its document.
 */
export function provenanceOfDocument (mount: SiteProvenance, document: ServingIntegration | undefined): SiteProvenance {
  if (document === undefined || document.row === (mount.servedFrom?.source ?? mount.source?.id)) return mount
  const { root: _theMountsOwn, ...rest } = mount
  const passedOver = mount.servedFrom?.failed
  return { ...rest, source: { id: document.row, name: document.name }, servedFrom: { source: document.row, checks: 'unchecked', ...(passedOver === undefined ? {} : { failed: passedOver }) }, ddoc: mount.ddoc.status === 'failed' ? mount.ddoc : { status: 'unchecked', refusals: [] } }
}

/** Whether the address is a DNS name loaded as one of the DNSLink values it publishes: its first hop holds the value, so the walk tried the name's values in turn and the person is told which loaded. */
function loadedAsDnsValue (provenance: SiteProvenance): boolean {
  const first = provenance.pointers[0]
  return first?.step === 'contenthash' && first.pointer.kind === 'dnslink' && first.pointer.target !== undefined
}

/**
 * `kept`: the verifier could not be asked now, so `provenance` is the last time it was. `wordCounts`: whether the word of the reader that checked the bytes counts (`checkerWordCounts`): a reader whose
 * word does not count checked nothing the page may rest on, so its words are those of a page nobody checked, while the reader stays named, so that what it is rated at still limits the page.
 * `installed`: the rows installed integrations brought, which name the sources tried first.
 */
export function protocolNameEvidence (provenance: SiteProvenance, page: ServedPage, now: number, kept: boolean, wordCounts = true, installed: InstalledRows = {}): NameEvidence {
  const address = `${page.scheme}://${page.name}`
  const identity = identityOf(provenance)
  const followed = followedVersion(provenance.root, provenance.version) !== undefined
  const served = provenance.servedFrom
  // A word of `verified` that names no row is not taken: nothing would then limit what the page shows to what that row is rated at.
  const named = served?.checks === 'verified' ? served.checkedBy : undefined
  const checkedBy = wordCounts ? named : undefined
  const words = CHECK_WORDS[checkedBy === undefined ? 'unchecked' : 'verified']
  // A file the browser refused as failing its check holds the page at Level 1 whoever read it, and its words are those of a danger.
  const failed = provenance.ddoc.status === 'failed' ? provenance.ddoc.resource : undefined
  const dnsValue = loadedAsDnsValue(provenance)
  const passedOver = dnsValue ? served?.failed ?? [] : []
  const loaded: LoadedFrom = {
    row: served?.source ?? provenance.source?.id ?? '',
    name: page.integration,
    text: `${page.integration} · ${words.words}`,
    tone: failed === undefined ? words.tone : 'danger',
    record: dnsValue ? recordWords(provenance, served?.record) : identity === undefined ? `the address ${address}` : `the address ${address}, which it says reads ${identity}${followed ? `; the address ${FOLLOWED_WORDS}` : ''}`,
    failed: passedOver.map((failure) => failureLine(failure, installed)),
    faulty: passedOver.filter((failure) => failure.sourceFault).map((failure) => failureLine(failure, installed)),
    protocol: { scheme: page.scheme, address },
    ...(named === undefined ? {} : { checkedBy: { row: named.id, name: named.name } })
  }
  const when = ago(now - provenance.mountedAt)
  // A page a named reader checked against the content id its address spells is known by that id, as the page of a name leading to the same record is; any other is known by its address.
  const filed = checkedBy === undefined ? undefined : checkedAddressContent(provenance)
  // A followed address fixes no bytes: the reader checked every byte against the version it found, which the feed's owner may move, so the words say that and never "against the address".
  const against = followed ? 'the latest version of the address it found' : 'the address'
  return {
    content: filed?.content ?? { source: 'live', address, integration: page.integration, ...(identity === undefined ? {} : { identity }), ...(failed === undefined ? {} : { failedResource: failed }) },
    loadedFrom: loaded,
    nameProven: filed?.pointersVerified ?? false,
    line: failed !== undefined
      ? `${page.integration} served ${address}, and a file of it failed its check and was not shown (${failed}), ${when}`
      : checkedBy === undefined
        ? `${page.integration} served ${address} and nothing checks what it sent, ${when}`
        : `${page.integration} served ${address}, and ${checkedBy.name} says it checked every byte against ${against}, ${when}`,
    rows: [
      { term: 'Served by', value: page.integration },
      { term: 'Address', value: address },
      ...(identity === undefined ? [] : [{ term: 'Mount reads', value: followed ? `${identity}; the address ${FOLLOWED_WORDS}` : identity }]),
      ...(dnsValue ? loadedFromRows(loaded) : []),
      { term: 'Checked', value: checkedBy === undefined ? `${when}: the shape and bounds of each answer, never the bytes` : `${when}: the shape and bounds of each answer, and every byte against ${against} by the word of ${checkedBy.name}` },
      ...(failed === undefined ? [] : [{ term: 'Refused', value: `${String(provenance.ddoc.refusals.length)} response(s) from ${page.mountedBy ?? page.integration} failed their check and were not used` }]),
      ...(kept ? [{ term: 'Now', value: 'It could not be checked again just now, so this is the last check.' }] : [])
    ]
  }
}
