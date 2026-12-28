// The files of a site that offers two integrations a spec installs and removes: a node and a resolver of the same site, each declaring the
// capability kinds the install asks about (`fs`, `secrets`, `tcp.connect`) so that each holds grants under its own principal. The pages are the
// Bitcoin node site's (`../node-pages/btc/`): a page host that answers `probeStore` and `probeSecrets`, the two reads the spec makes of what
// the host kept. Only the manifest is this folder's.
import { btcNodeSiteFiles } from '../node-pages/btc-site.mjs'

const QUOTA = { quotaBytes: 1_048_576 }

/** What the node declares: a folder of its own, secrets, and one server to connect to. */
export const NODE_CAPABILITIES = { fs: QUOTA, secrets: {}, net: { tcp: { connect: ['127.0.0.1:9'] } } }

/** What the resolver declares: a folder of its own and secrets, no network. */
export const RESOLVER_CAPABILITIES = { fs: QUOTA, secrets: {} }

/**
 * @param {{ version?: string }} [options]
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function removalSiteFiles ({ version = '1.0.0' } = {}) {
  const files = btcNodeSiteFiles({ esplora: 'http://127.0.0.1:9', version })
  const manifest = JSON.parse(files['.well-known/orivon.json'])
  manifest.id = 'removal.site.example'
  manifest.name = 'Removal site'
  manifest.integrations = manifest.integrations.map((integration) => ({ ...integration, capabilities: integration.id === 'node' ? NODE_CAPABILITIES : RESOLVER_CAPABILITIES }))
  return { ...files, '.well-known/orivon.json': JSON.stringify(manifest) }
}
