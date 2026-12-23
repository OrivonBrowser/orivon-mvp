// The one tunnel Orivon provides itself, the person's own address, and which row the default tunnel is. Every tunnel row that is on can be picked. The default
// tunnel is `network.route.kind`, a tunnel's key, which Settings (under Tunnels) and the tunnel button's Browser-wide panel write.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { BROWSER_SCOPE, entriesOf, findEntry } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { SOCKS5_KEY, tunnelKeyOf } from '../../route/tunnel-keys.js'
import { ORIVON_MARK } from './marks.js'

export const SOCKS5_ID = 'builtin:socks5'

export const tunnelsSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: SOCKS5_ID, type: 'tunnel', key: BROWSER_SCOPE, name: 'Your own SOCKS5 address', icon: ORIVON_MARK, installedAt: 0 }
]

/** The value of `network.route.kind` that the built-in tunnel's row stands for; undefined for any other row. */
export const kindOfTunnelId = (id: string): string | undefined => id === SOCKS5_ID ? SOCKS5_KEY : undefined

/** The installed tunnel integrations that are on, in the person's order. */
export function installedTunnelsOn (entries: readonly IntegrationEntry[]): readonly IntegrationEntry[] {
  return entriesOf(entries, 'tunnel', BROWSER_SCOPE).filter((row) => !row.builtIn && row.state === 'on')
}

/** The row of the default tunnel. Undefined while the setting names a tunnel that is not there or not on: nothing stands in for it. */
export function defaultTunnelRow (entries: readonly IntegrationEntry[], kind: unknown): IntegrationEntry | undefined {
  if (kind === SOCKS5_KEY) return findEntry(entries, { id: SOCKS5_ID, key: BROWSER_SCOPE })
  return installedTunnelsOn(entries).find((row) => row.principal !== undefined && tunnelKeyOf(row.principal) === kind)
}
