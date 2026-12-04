// The icon an integration's page draws beside each of its grants: the id of a glyph in `src/renderer/pages/shared/grant-icons.ts`, so a grant
// wears the glyph the site-info popup gives the permission it most resembles (a device, the network, a lock on keys).
import type { IntegrationType } from '../../contracts/index.js'
import { serverOfNetGrant } from '../../standards/net-need.js'
import { BACKGROUND_GRANT_ID, BROWSER_CALLS_GRANT_ID, SHARE_GRANT_ID } from '../../standards/risk-table.js'
import { capabilityOfGrantId } from './capability-grant-id.js'
import { NAME_CALLS_GRANT_ID } from './name-call-words.js'

/** The glyphs a grant may wear. The first two are drawn for integrations only: running in the background, and looking a name up. */
export type IntegrationGrantIcon =
  | 'grant-background' | 'grant-names' | 'devices.hid' | 'media.camera' | 'https.connect' | 'code-network' | 'code-storage' | 'code-score'
  | 'secrets' | 'id' | 'tcp.listen.network' | 'web.context' | 'web.embed' | 'file' | 'directory'

/** One for each type, so a type added to the contracts without one fails the typecheck. */
const TYPE_ICONS: Readonly<Record<IntegrationType, IntegrationGrantIcon>> = {
  account: 'secrets',
  crypto: 'code-network',
  'address-list': 'id',
  payment: 'secrets',
  'network-node': 'code-network',
  tunnel: 'tcp.listen.network',
  'name-resolution': 'grant-names',
  'data-gathering': 'code-storage',
  'web3-score': 'code-score',
  extension: 'web.context',
  library: 'file',
  standard: 'file',
  catalogue: 'directory',
  dashboard: 'web.embed',
  search: 'grant-names',
  'link-scheme': 'https.connect',
  'ai-agent': 'web.context',
  protocol: 'https.connect'
}

/** The icon of the grant `id` of an integration of `type`: the extra grants have their own, and the grant that carries the type's name wears the type's. */
export function grantIconOf (id: string, type: IntegrationType): IntegrationGrantIcon {
  if (id === BACKGROUND_GRANT_ID) return 'grant-background'
  if (id === SHARE_GRANT_ID || id === BROWSER_CALLS_GRANT_ID) return 'code-network'
  const kind = capabilityOfGrantId(id)
  if (kind === 'devices.hid' || kind === 'media.camera') return kind
  if (id === NAME_CALLS_GRANT_ID) return 'grant-names'
  if (serverOfNetGrant(id) !== undefined) return 'https.connect'
  return TYPE_ICONS[type]
}
