// The tunnels Orivon ships beside the installed ones, and which row the default tunnel is. Every tunnel row that is on can be picked. The default
// tunnel is `network.route.kind`, a tunnel's key: Settings, under Tunnels, and Make default on a row of Integrations (`../default-tunnel.ts`) both
// write it through the settings store.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { BROWSER_SCOPE, entriesOf, findEntry } from '../../../integrations/registry-model.js'
import type { EntryState, IntegrationEntry } from '../../../integrations/registry-model.js'
import { SHARED_INSTALLED_KEY, SOCKS5_KEY, defaultTunnelOfBuild, principalOfKey, tunnelKeyOf } from '../../route/tunnel-keys.js'
import { ORIVON_MARK } from './marks.js'

export const NYM_ID = 'builtin:nym'
export const SOCKS5_ID = 'builtin:socks5'

export const tunnelsSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: NYM_ID, type: 'tunnel', key: BROWSER_SCOPE, name: 'Nym mixnet', icon: 'nym', installedAt: 0 },
  { builtIn: true, id: SOCKS5_ID, type: 'tunnel', key: BROWSER_SCOPE, name: 'Your own SOCKS5 address', icon: ORIVON_MARK, installedAt: 0 }
]

/** The value of `network.route.kind` that a built-in tunnel's row stands for; undefined for any other row. */
export const kindOfTunnelId = (id: string): string | undefined => id === NYM_ID ? defaultTunnelOfBuild() : id === SOCKS5_ID ? SOCKS5_KEY : undefined

/** The installed tunnel integrations that are on, in the person's order. */
export function installedTunnelsOn (entries: readonly IntegrationEntry[]): readonly IntegrationEntry[] {
  return entriesOf(entries, 'tunnel', BROWSER_SCOPE).filter((row) => !row.builtIn && row.state === 'on')
}

/** The row of the default tunnel. Undefined while the setting names a tunnel that is not there or not on: nothing stands in for it. */
export function defaultTunnelRow (entries: readonly IntegrationEntry[], kind: unknown): IntegrationEntry | undefined {
  if (kind === SOCKS5_KEY) return findEntry(entries, { id: SOCKS5_ID, key: BROWSER_SCOPE })
  if (kind === defaultTunnelOfBuild()) return findEntry(entries, { id: NYM_ID, key: BROWSER_SCOPE })
  const on = installedTunnelsOn(entries)
  // While no tunnel is known by the shared key, the first one on answers to it, as the routes read it.
  if (kind === SHARED_INSTALLED_KEY && principalOfKey(SHARED_INSTALLED_KEY) === undefined) return on[0]
  return on.find((row) => row.principal !== undefined && tunnelKeyOf(row.principal) === kind)
}

/** The state the Integrations page shows a row of the whole browser's tunnels, so its Default stands on the row the setting names: that row reads on, every other one that is not off reads idle. */
export function shownTunnelState (entry: IntegrationEntry, defaultId: string | undefined): EntryState {
  if (defaultId === undefined || entry.type !== 'tunnel' || entry.key !== BROWSER_SCOPE || entry.state === 'off') return entry.state
  return entry.id === defaultId ? 'on' : 'idle'
}
