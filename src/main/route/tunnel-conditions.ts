// What the person's own tunnel says of its row: the address in Settings. Registered where the routes are known, so the registry of conditions names no tunnel.
// Electron-free: the settings and the tunnel come in. An installed tunnel's row is judged by its health.
import { SOCKS5_ID } from '../integrations/builtins/tunnels.js'
import { needsSetup, WORKING } from '../integrations/own-conditions.js'
import type { Own, OwnConditions } from '../integrations/own-conditions.js'
import { ownConditionsOf } from '../integrations/own-conditions.js'
import type { SubsystemContext } from '../registry.js'


type TunnelSettingKey = 'network.route.kind' | 'network.route.proxy'
const KEYS: ReadonlySet<string> = new Set<TunnelSettingKey>(['network.route.kind', 'network.route.proxy'])

/** Where the tunnel's row reads what is true now. */
export interface TunnelConditionSources {
  readonly settings: {
    readonly get: (key: TunnelSettingKey) => unknown
    readonly onChange: (listener: (change: { readonly key: string }) => void) => () => void
  }
}

/** The own address works while the tunnel is the one in use and the person gave an address; a tunnel that is not the one in use has nothing to wait for. */
function socks5Condition (sources: TunnelConditionSources): Own {
  if (sources.settings.get('network.route.kind') !== 'socks5') return WORKING
  const address = sources.settings.get('network.route.proxy')
  return typeof address === 'string' && address !== '' ? WORKING : needsSetup('No address in Settings')
}

/** Takes the condition of the SOCKS5 row. Returns its removal. */
export function registerTunnelConditions (conditions: Pick<OwnConditions, 'register'>, sources: TunnelConditionSources): () => void {
  const onChange = (listener: () => void): (() => void) => sources.settings.onChange(({ key }) => { if (KEYS.has(key)) listener() })
  return conditions.register({ matches: (entry) => entry.id === SOCKS5_ID, read: () => socks5Condition(sources), onChange })
}

/** Takes the tunnel's condition into the registry of this process, once the settings exist. */
export function registerTunnelConditionsOf (ctx: SubsystemContext, settings: TunnelConditionSources['settings']): () => void {
  return registerTunnelConditions(ownConditionsOf(ctx), { settings })
}
