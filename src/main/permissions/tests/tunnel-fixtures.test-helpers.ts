import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { BROWSER_SCOPE } from '../../../integrations/registry-model.js'
import { principalOfKey, tunnelKeyOf } from '../../route/tunnel-keys.js'
import type { TunnelView } from '../../route/tunnel-view.js'

// Installed tunnels as the registry holds them, and the rows a page is given of the tunnels, for the tests of the tunnel popup.

export const TOR_PRINCIPAL = 'integration:https://tor.example#tunnel'
export const RELAY_PRINCIPAL = 'integration:https://relay.example#tunnel'
export const TOR_KEY = tunnelKeyOf(TOR_PRINCIPAL)
export const RELAY_KEY = tunnelKeyOf(RELAY_PRINCIPAL)

export const tunnelEntry = (principal: string, name: string, state: 'on' | 'off' = 'on'): IntegrationEntry =>
  ({ id: principal.replace('integration:', ''), principal, type: 'tunnel', key: BROWSER_SCOPE, builtIn: false, name, scope: 'browser', state, order: 0 }) as unknown as IntegrationEntry

export const TOR_ENTRY = tunnelEntry(TOR_PRINCIPAL, 'Tor')
export const RELAY_ENTRY = tunnelEntry(RELAY_PRINCIPAL, 'Relay')

/** The tunnel the build's packet list carries over under the key `nym`: an installed row like any other. */
export const NYM_PRINCIPAL = principalOfKey('nym') ?? ''
export const NYM_ENTRY = tunnelEntry(NYM_PRINCIPAL, 'Nym')

export const NYM_VIEW: TunnelView = { key: 'nym', name: 'Nym', state: 'idle', connections: 0 }
export const PROXY_VIEW: TunnelView = { key: 'socks5', name: 'Your proxy', state: 'idle', connections: 0 }
export const RELAY_VIEW: TunnelView = { key: RELAY_KEY, name: 'Relay', from: 'https://relay.example', state: 'idle', connections: 0 }
export const BUILT_IN_VIEWS: readonly TunnelView[] = [NYM_VIEW, PROXY_VIEW]
