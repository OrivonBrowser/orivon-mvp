// The files of a site whose name resolver answers for a namespace and declares contracts, and whose second integration signs the change of a record of a name through the person's wallet
// when a spec asks (files/signer.js), with the word `otherRecords` when a spec gives one. The signer is a link scheme whose page never opens a link, since no name resolver may use the signing group
// of `ETH_0_1` (an install refuses it to one, whose answers a tab loads): it is an integration of the resolver's own site that is not the resolver, so its word is the word of a caller that does not
// answer for the contract.
import { fixturensResolverFiles } from '../fixturens-resolver/site.mjs'
import { siteFiles } from '../site-files.mjs'
import { fileURLToPath } from 'node:url'

const SIGNER_FILES = siteFiles(fileURLToPath(new URL('./files/', import.meta.url)))

/** The id of the signing integration, beside the resolver's `fixturens`. */
export const RECORD_SIGNER_ID = 'signer'

/**
 * @param {{ appId: string, namespaces: string[], title?: string, contracts?: unknown[] }} options
 *   `appId`: the package name the manifest declares; `namespaces`: what the resolver claims; `contracts`: the contracts the resolver declares for its name system's calls
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function recordSignerFiles ({ appId, namespaces, title = 'Record signer', contracts }) {
  const base = fixturensResolverFiles({ appId, namespaces, title, ...(contracts === undefined ? {} : { contracts }) })
  const manifest = JSON.parse(base['.well-known/orivon.json'])
  const signer = { type: 'link-scheme', id: RECORD_SIGNER_ID, name: `${title} signer`, schemes: ['recordsign'], entry: 'signer.html', uses: [{ code: 'ETH_0_1', why: 'Signs the change of a record the person asked for.' }] }
  return {
    ...base,
    ...SIGNER_FILES,
    '.well-known/orivon.json': JSON.stringify({ ...manifest, assets: [...manifest.assets, ...Object.keys(SIGNER_FILES)], integrations: [...manifest.integrations, signer] })
  }
}
