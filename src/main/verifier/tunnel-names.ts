// What the host calls each tunnel. The host knows tunnels by key alone, so the names go to it in its config, and it starts again when they or the set of tunnels change.

import { UNLISTED_BUILD_KEY } from '../route/route-state.js'
import type { TunnelKind } from '../route/route-state.js'
import { SOCKS5_KEY, knownTunnels, tunnelKeyOf } from '../route/tunnel-keys.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'

/** The names the Settings page and the error pages use for the tunnels that are no installed integration's. The build's own goes when the package that owns it is listed. */
const OWN_NAMES: Readonly<Record<TunnelKind, string>> = { [SOCKS5_KEY]: 'your proxy', [UNLISTED_BUILD_KEY]: 'Nym' }

export function tunnelNames (entries: readonly IntegrationEntry[]): Record<TunnelKind, string> {
  const installed = entries.flatMap((row) => row.type === 'tunnel' && row.principal !== undefined ? [[tunnelKeyOf(row.principal), row.name] as const] : [])
  return { ...OWN_NAMES, ...Object.fromEntries(installed) }
}

/** One word for the tunnels the host is told of: it differs exactly when the host's config would name other tunnels, or name them otherwise. */
export function tunnelsSignature (entries: readonly IntegrationEntry[]): string {
  const names = tunnelNames(entries)
  return JSON.stringify([...knownTunnels()].sort().map((key) => [key, names[key] ?? null]))
}
