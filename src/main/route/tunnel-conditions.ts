// What the two tunnels the browser runs say of their rows: the switch in Settings and the tunnel's own state for one, the address in Settings for
// the other. Registered where the routes are known, so the registry of conditions names no tunnel. Electron-free: the settings and the tunnel come in.
import { NYM_ID, SOCKS5_ID } from '../integrations/builtins/tunnels.js'
import { failing, needsSetup, STARTING, WORKING } from '../integrations/own-conditions.js'
import type { Own, OwnConditions } from '../integrations/own-conditions.js'
import { ownConditionsOf } from '../integrations/own-conditions.js'
import type { SubsystemContext } from '../registry.js'
import type { RouteService } from './route-service.js'

export const TURNED_OFF = 'Turned off in Settings'

type TunnelSettingKey = 'network.nym.enabled' | 'network.route.kind' | 'network.route.proxy'
const KEYS: ReadonlySet<string> = new Set<TunnelSettingKey>(['network.nym.enabled', 'network.route.kind', 'network.route.proxy'])

/** Where the tunnels' rows read what is true now. */
export interface TunnelConditionSources {
  readonly settings: {
    readonly get: (key: TunnelSettingKey) => unknown
    readonly onChange: (listener: (change: { readonly key: string }) => void) => () => void
  }
  readonly routes: Pick<RouteService, 'nym'>
}

function nymCondition (sources: TunnelConditionSources): Own {
  if (sources.settings.get('network.nym.enabled') !== true) return needsSetup(TURNED_OFF)
  const state = sources.routes.nym.state()
  switch (state.state) {
    case 'connecting': return STARTING
    case 'failed': return failing(state.reason)
    case 'unavailable': return needsSetup(state.reason)
    case 'off': case 'idle': case 'ready': return WORKING
  }
}

/** The own address works while the tunnel is the one in use and the person gave an address; a tunnel that is not the one in use has nothing to wait for. */
function socks5Condition (sources: TunnelConditionSources): Own {
  if (sources.settings.get('network.route.kind') !== 'socks5') return WORKING
  const address = sources.settings.get('network.route.proxy')
  return typeof address === 'string' && address !== '' ? WORKING : needsSetup('No address in Settings')
}

/** Takes the condition of the Nym row and of the SOCKS5 row. Returns the removal of both. */
export function registerTunnelConditions (conditions: Pick<OwnConditions, 'register'>, sources: TunnelConditionSources): () => void {
  const onChange = (listener: () => void): (() => void) => {
    const stops = [sources.settings.onChange(({ key }) => { if (KEYS.has(key)) listener() }), sources.routes.nym.onChange(listener)]
    return () => { for (const stop of stops) stop() }
  }
  const stops = [
    conditions.register({ matches: (entry) => entry.id === NYM_ID, read: () => nymCondition(sources), onChange }),
    conditions.register({ matches: (entry) => entry.id === SOCKS5_ID, read: () => socks5Condition(sources), onChange })
  ]
  return () => { for (const stop of stops) stop() }
}

/** Takes the tunnels' conditions into the registry of this process, once the routes and the settings exist. */
export function registerTunnelConditionsOf (ctx: SubsystemContext, settings: TunnelConditionSources['settings']): () => void {
  return ctx.routes === undefined ? () => {} : registerTunnelConditions(ownConditionsOf(ctx), { settings, routes: ctx.routes })
}
