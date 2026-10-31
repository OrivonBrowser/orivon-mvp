// The two tunnels Orivon ships, and the installed tunnel that may stand in the third place. Settings, under Tunnels, is where the person
// chooses between them (`network.route.kind`); the registry mirrors that choice and never writes it. The installed tunnel the person
// switched on for the whole browser is the one `network.route.kind` = `integration` names, and the routes use it while it is on.
import { setState } from '../../../integrations/registry-edit.js'
import type { NewBuiltIn, RegistryEdit } from '../../../integrations/registry-edit.js'
import { BROWSER_SCOPE, entriesOf, findEntry } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'

export const NYM_ID = 'builtin:nym'
export const SOCKS5_ID = 'builtin:socks5'

export const tunnelsSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: NYM_ID, type: 'tunnel', key: BROWSER_SCOPE, name: 'Nym mixnet', installedAt: 0 },
  { builtIn: true, id: SOCKS5_ID, type: 'tunnel', key: BROWSER_SCOPE, name: 'Your own SOCKS5 address', installedAt: 0 }
]

/** The built-in tunnel a value of `network.route.kind` chooses; anything but `socks5` is Nym, as the setting's default is (`integration` names an installed tunnel, and with none active it reads as Nym). */
export const tunnelIdFor = (kind: unknown): string => kind === 'socks5' ? SOCKS5_ID : NYM_ID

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
