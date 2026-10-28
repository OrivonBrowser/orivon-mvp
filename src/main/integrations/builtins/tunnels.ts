// The two tunnels Orivon ships. Settings, under Tunnels, is where the person chooses between them
// (`network.route.kind`); the registry mirrors that choice and never writes it.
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

/** The tunnel a value of `network.route.kind` chooses; anything but `socks5` is Nym, as the setting's default is. */
export const tunnelIdFor = (kind: unknown): string => kind === 'socks5' ? SOCKS5_ID : NYM_ID

/** Makes the tunnel the setting chose the active one, unless an installed tunnel is: that one is the person's own choice, made in the registry. */
export function followTunnel (kind: unknown): (entries: readonly IntegrationEntry[]) => RegistryEdit {
  return (entries) => {
    if (entriesOf(entries, 'tunnel', BROWSER_SCOPE).some((row) => !row.builtIn && row.state === 'on')) return { ok: true, entries }
    const ref = { id: tunnelIdFor(kind), key: BROWSER_SCOPE }
    return findEntry(entries, ref) === undefined ? { ok: true, entries } : setState(entries, ref, 'on')
  }
}
