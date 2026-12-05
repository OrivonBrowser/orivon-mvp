// The files of a site whose one integration is a name resolver that signs the change of a record through the person's wallet, with the word `otherRecords`
// when a spec gives one (files/signer.js). It is the resolver of test/apps/integrations/fixturens-resolver/ with that page function added and the use of
// `ETH_0_1` declared. Two copies with different `appId` and namespace are two principals: the one that declares a contract answers for it, the other only calls it.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { fixturensResolverFiles } from '../fixturens-resolver/site.mjs'

const SIGNER = readFileSync(fileURLToPath(new URL('./files/signer.js', import.meta.url)), 'utf8')

/**
 * @param {{ appId: string, namespaces: string[], title?: string, contracts?: unknown[] }} options
 *   `appId`: the package name the manifest declares; `namespaces`: what the resolver claims; `contracts`: the contracts it declares for its name system's calls, none for a copy that only calls
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function recordSignerFiles ({ appId, namespaces, title = 'Record signer', contracts }) {
  const base = fixturensResolverFiles({ appId, namespaces, title, ...(contracts === undefined ? {} : { contracts }), uses: [{ code: 'ETH_0_1', why: 'Signs the change of a record the person asked for.' }] })
  const manifest = JSON.parse(base['.well-known/orivon.json'])
  return {
    ...base,
    'index.html': base['index.html'].replace('<script src="/resolver.js"></script>', '<script src="/resolver.js"></script>\n<script src="/signer.js"></script>'),
    'signer.js': SIGNER,
    '.well-known/orivon.json': JSON.stringify({ ...manifest, assets: [...manifest.assets, 'signer.js'] })
  }
}
