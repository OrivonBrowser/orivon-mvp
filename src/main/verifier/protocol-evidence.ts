// What the site info says of a page an integration served for a scheme it claims: the integration that served it and the address, never a level.
// The bytes are the integration's word, so the level comes from the Web3 Score of the integration (`protocol-trust.ts`) and of the address.
import { CHECK_WORDS } from '../../protocols/resolution/load-order.js'
import type { SiteProvenance } from '../../protocols/verifier-host/protocol.js'
import type { ServingIntegration } from './document-loads.js'
import type { LoadedFrom, NameEvidence } from './name-evidence.js'
import { ago } from './status-view.js'

/** The page an integration served: the scheme it claims, the name in its own spelling, and the integration by the name the person reads it under. */
export interface ServedPage {
  readonly scheme: string
  readonly name: string
  readonly integration: string
}

/** What a mount through a claimed scheme's row reports: its identity when the row gave one. */
function identityOf (provenance: SiteProvenance): string | undefined {
  return provenance.root !== undefined && 'identity' in provenance.root ? provenance.root.identity : undefined
}

/**
 * What a mount says, read for a document an integration served: the mount's own when that integration made it, and for a document another row served (the scheme
 * is served by a different row now) the document's integration, with none of the mount's identity, since the mount belongs to the row that made it.
 */
export function provenanceOfDocument (mount: SiteProvenance, document: ServingIntegration | undefined): SiteProvenance {
  if (document === undefined || document.row === (mount.servedFrom?.source ?? mount.source?.id)) return mount
  const { root: _theMountsOwn, ...rest } = mount
  return { ...rest, source: { id: document.row, name: document.name }, servedFrom: { source: document.row, checks: mount.servedFrom?.checks ?? 'unchecked' } }
}

/** `kept`: the verifier could not be asked now, so `provenance` is the last time it was. */
export function protocolNameEvidence (provenance: SiteProvenance, page: ServedPage, now: number, kept: boolean): NameEvidence {
  const address = `${page.scheme}://${page.name}`
  const identity = identityOf(provenance)
  const words = CHECK_WORDS[provenance.servedFrom?.checks ?? 'unchecked']
  const loaded: LoadedFrom = {
    row: provenance.servedFrom?.source ?? provenance.source?.id ?? '',
    name: page.integration,
    text: `${page.integration} · ${words.words}`,
    tone: words.tone,
    record: identity === undefined ? `the address ${address}` : `the address ${address}, which it says reads ${identity}`,
    failed: [],
    faulty: [],
    protocol: { scheme: page.scheme, address }
  }
  return {
    content: { source: 'live', address, integration: page.integration, ...(identity === undefined ? {} : { identity }) },
    loadedFrom: loaded,
    nameProven: false,
    line: `${page.integration} served ${address} and nothing checks what it sent, ${ago(now - provenance.mountedAt)}`,
    rows: [
      { term: 'Served by', value: page.integration },
      { term: 'Address', value: address },
      ...(identity === undefined ? [] : [{ term: 'Mount reads', value: identity }]),
      { term: 'Checked', value: `${ago(now - provenance.mountedAt)}: the shape and bounds of each answer, never the bytes` },
      ...(kept ? [{ term: 'Now', value: 'It could not be checked again just now, so this is the last check.' }] : [])
    ]
  }
}
