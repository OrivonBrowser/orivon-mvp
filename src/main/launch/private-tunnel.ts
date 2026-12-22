// The tunnel a private session is held to: whether a folder's rows hold it, what the person calls it, and which one "Private window with
// <tunnel>" opens. Read from the folder's own rows, so it can be asked before anything of the browser has started. No Electron.
import { entriesOf, BROWSER_SCOPE } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { readInstalledEntries } from '../integrations/registry-store.js'
import type { TunnelKind } from '../route/route-state.js'
import { SHARED_INSTALLED_KEY, SOCKS5_KEY, isBuildTunnel, ownKeyOf, principalOfKey, tunnelKeyOf } from '../route/tunnel-keys.js'

const installedTunnels = (dir: string): readonly IntegrationEntry[] =>
  entriesOf(readInstalledEntries(dir), 'tunnel', BROWSER_SCOPE).filter((row) => !row.builtIn && row.principal !== undefined && row.state !== 'off')

const rowOf = (dir: string, key: TunnelKind): IntegrationEntry | undefined =>
  installedTunnels(dir).find((row) => row.principal !== undefined && (tunnelKeyOf(row.principal) === key || ownKeyOf(row.principal) === key))

/** Whether the folder `dir` holds the tunnel `key`, switched on. The person's own address is never one: a session cannot be held to it. */
export function holdsTunnel (dir: string, key: TunnelKind): boolean {
  return key !== SOCKS5_KEY && rowOf(dir, key) !== undefined
}

/** What the person calls the tunnel `key`, or null when nothing in `dir` names it. */
export function tunnelNameOf (dir: string, key: TunnelKind): string | null {
  return rowOf(dir, key)?.name ?? null
}

/**
 * The key "Private window with <tunnel>" opens when the browser's default is `kind`: that tunnel, or the first installed one when the default is the person's own address. Null
 * when there is none. The key is one a new process can read for itself: the shared key of an earlier build becomes the key of the integration it stands for.
 */
export function tunnelToOpen (dir: string, kind: TunnelKind): TunnelKind | null {
  const first = installedTunnels(dir)[0]
  if (kind === SOCKS5_KEY) return first?.principal === undefined ? null : ownKeyOf(first.principal)
  if (kind !== SHARED_INSTALLED_KEY) return kind
  const principal = principalOfKey(kind) ?? installedTunnels(dir).find((row) => row.principal !== undefined && !isBuildTunnel(row.principal))?.principal
  return principal === undefined ? kind : ownKeyOf(principal)
}
