// How the package declares its tunnel, as any tunnel a site offers declares itself: in the manifest of its own bundle, with the one capability
// it needs. The mixnet picks gateways at any port, so the grant is every `https` address; loopback and the local network stay refused.
import type { TunnelIntegration } from '../../contracts/index.js'
import { ICON, PAGE_ENTRY } from './paths.js'

export const NYM_PACKAGE = 'nym'
export const NYM_APP_ID = `orivon.${NYM_PACKAGE}`
export const NYM_ID = 'nym'
export const NYM_NAME = 'Nym mixnet'
export const NYM_SUMMARY = 'A mixnet: sites see its exit address. The websites you put on it share one tunnel; each installed app has its own.'
export const NYM_VERSION = '1.0.0'

export const NYM_DECLARATION: TunnelIntegration = {
  type: 'tunnel',
  id: NYM_ID,
  name: NYM_NAME,
  hosting: 'page',
  entry: PAGE_ENTRY,
  icon: ICON,
  kinds: ['tcp', 'udp'],
  capabilities: { net: { https: { connect: ['*:*'] } } }
}
