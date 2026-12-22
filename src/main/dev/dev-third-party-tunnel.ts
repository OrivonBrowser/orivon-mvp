// Test builds only: makes an installed tunnel integration the active one, or removes it, as the registry's rows do, and reads what the
// routes then say, so an end-to-end run can prove which way a website leaves. Both go through the registry service, so the
// routes hear of them as they hear of the person's own change. Gated on the compiled-in flag of the developer grant, so an ordinary
// build carries none of it: scripts/guards/dev-grant-absent.mjs looks for the global below in the output. Reachable only from Node
// code already running in this process (Playwright's evaluate()), never from a renderer.
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { RouteService } from '../route/route-service.js'
import type { TunnelKind } from '../route/route-state.js'
import { tunnelKeyOf } from '../route/tunnel-keys.js'
import type { Profile } from '../route/site-partition.js'
import { replaceActive, setState } from '../../integrations/registry-edit.js'
import type { Principal } from '../../broker/policy/principal.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface ThirdPartyTunnelSeam {
  /** Makes the installed tunnel of `principal` the active one of the tunnels, as switching its row on does. */
  activate: (principal: Principal) => { readonly ok: boolean, readonly reason?: string }
  /** Removes the installed integration of `principal` with its rows. */
  remove: (principal: Principal) => { readonly ok: boolean, readonly reason?: string }
  /** The tunnel `origin` leaves through and the profile it lives in now. */
  facts: (origin: string) => { readonly kind: TunnelKind | null, readonly profile: Profile | null }
  /** The key of the installed tunnel of `principal`. */
  keyOf: (principal: Principal) => TunnelKind
  /** Sends `origin` through the tunnel `kind` (null: none), as its switch does. */
  choose: (origin: string, kind: TunnelKind | null) => Promise<void>
  /** Switches the installed tunnel of `principal` off. */
  switchOff: (principal: Principal) => { readonly ok: boolean, readonly reason?: string }
}

declare global {
  // Undefined except inside a process this seam was installed in.
  var __orivonDevThirdPartyTunnel: ThirdPartyTunnelSeam | undefined
}

/** Installs the seam when this is a test build. */
export function installThirdPartyTunnelSeam (integrations: Pick<IntegrationsService, 'change' | 'uninstall' | 'entries'>, routes: Pick<RouteService, 'hub' | 'routeSwitch'>): void {
  if (!SEAM_ENABLED) return
  const rowOf = (principal: Principal) => integrations.entries().find((row) => row.principal === principal)
  globalThis.__orivonDevThirdPartyTunnel = {
    activate: (principal) => {
      const row = rowOf(principal)
      if (row === undefined) return { ok: false, reason: 'unknown-entry' }
      const done = integrations.change((entries) => replaceActive(entries, { id: row.id, key: row.key }))
      return done.ok ? { ok: true } : { ok: false, reason: done.reason }
    },
    remove: (principal) => {
      const row = rowOf(principal)
      if (row === undefined) return { ok: false, reason: 'unknown-entry' }
      const done = integrations.uninstall(row.id)
      return done.ok ? { ok: true } : { ok: false, reason: done.reason }
    },
    facts: (origin) => ({ kind: routes.hub.kindOf(origin) ?? null, profile: routes.hub.profileFor(origin) ?? null }),
    keyOf: (principal) => tunnelKeyOf(principal),
    choose: async (origin, kind) => { await routes.routeSwitch.choose(origin, kind) },
    switchOff: (principal) => {
      const row = rowOf(principal)
      if (row === undefined) return { ok: false, reason: 'unknown-entry' }
      const done = integrations.change((entries) => setState(entries, { id: row.id, key: row.key }, 'off'))
      return done.ok ? { ok: true } : { ok: false, reason: done.reason }
    }
  }
}
