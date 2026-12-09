// The two tunnels Orivon ships, and the installed tunnel that may stand in the third place. The default tunnel is `network.route.kind`: Settings,
// under Tunnels, and Make default on a row of Integrations (`../default-tunnel.ts`) both write it through the settings store, and the registry
// mirrors it here. The installed tunnel the person switched on for the whole browser is the one `network.route.kind` = `integration` names, and
// the routes use it while it is on.
import { setState } from '../../../integrations/registry-edit.js'
import type { NewBuiltIn, RegistryEdit } from '../../../integrations/registry-edit.js'
import { BROWSER_SCOPE, entriesOf, findEntry } from '../../../integrations/registry-model.js'
import type { EntryState, IntegrationEntry } from '../../../integrations/registry-model.js'
import { ORIVON_MARK } from './marks.js'

export const NYM_ID = 'builtin:nym'
export const SOCKS5_ID = 'builtin:socks5'

export const tunnelsSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: NYM_ID, type: 'tunnel', key: BROWSER_SCOPE, name: 'Nym mixnet', icon: 'nym', installedAt: 0 },
  { builtIn: true, id: SOCKS5_ID, type: 'tunnel', key: BROWSER_SCOPE, name: 'Your own SOCKS5 address', icon: ORIVON_MARK, installedAt: 0 }
]

/** The built-in tunnel a value of `network.route.kind` chooses; anything but `socks5` is Nym, as the setting's default is (`integration` names an installed tunnel, and with none active it reads as Nym). */
export const tunnelIdFor = (kind: unknown): string => kind === 'socks5' ? SOCKS5_ID : NYM_ID

/** The value of `network.route.kind` that a built-in tunnel's row stands for; undefined for any other row. */
export const kindOfTunnelId = (id: string): 'nym' | 'socks5' | undefined => id === NYM_ID ? 'nym' : id === SOCKS5_ID ? 'socks5' : undefined

/** The installed tunnel integration that is active: the row of one the person switched on for the whole browser. Exclusive with the built-in rows, so at most one. */
export function activeInstalledTunnel (entries: readonly IntegrationEntry[]): IntegrationEntry | undefined {
  return entriesOf(entries, 'tunnel', BROWSER_SCOPE).find((row) => !row.builtIn && row.state === 'on')
}

/** Makes the tunnel the setting chose the active one, unless an installed tunnel is: that one is the person's own choice, made in the registry. */
export function followTunnel (kind: unknown): (entries: readonly IntegrationEntry[]) => RegistryEdit {
  return (entries) => {
    if (activeInstalledTunnel(entries) !== undefined) return { ok: true, entries }
    const ref = { id: tunnelIdFor(kind), key: BROWSER_SCOPE }
    return findEntry(entries, ref) === undefined ? { ok: true, entries } : setState(entries, ref, 'on')
  }
}

/** The row of the default tunnel: the installed one while the setting names it, else the built-in one the setting chooses. Undefined while the setting names an installed tunnel and none is on. */
export function defaultTunnelRow (entries: readonly IntegrationEntry[], kind: unknown): IntegrationEntry | undefined {
  return kind === 'integration' ? activeInstalledTunnel(entries) : findEntry(entries, { id: tunnelIdFor(kind), key: BROWSER_SCOPE })
}

/** The state the Integrations page shows a row of the whole browser's tunnels, so its Default stands on the row the setting names: that row reads on, every other one that is not off reads idle. */
export function shownTunnelState (entry: IntegrationEntry, defaultId: string | undefined): EntryState {
  if (defaultId === undefined || entry.type !== 'tunnel' || entry.key !== BROWSER_SCOPE || entry.state === 'off') return entry.state
  return entry.id === defaultId ? 'on' : 'idle'
}
