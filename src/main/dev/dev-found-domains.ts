// Test builds only: records a domain as found for a carrier, switches or forgets one, and reads what the record and the name router hold, so an end-to-end run can
// prove what a found domain does without a proxy that has to be opened first. What a run needs at launch is a file: `found-domains.json` in the profile, written
// as `seedProfile` writes the settings (`test/support/found-domains-support.ts`). Every call goes through the service, so what it refuses a person's proxy cannot make
// found either. Gated on the compiled-in flag of the developer grant, so an ordinary build carries none of it: scripts/guards/dev-grant-absent.mjs looks for the global
// below in the output. Reachable only from Node code already running in this process (Playwright's evaluate()), never from a renderer.

import { NAME_ROUTER } from '../../protocols/name-router.js'
import type { NamePath, NameRouterSnapshot } from '../../protocols/name-router.js'
import type { FoundCarrier, FoundDomain, FoundState } from '../../protocols/found-domains.js'
import type { FoundDomainsService, FoundRecordResult } from '../route/tunnel-domains-service.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface FoundDomainsSeam {
  record: (domain: string, carrier: FoundCarrier) => FoundRecordResult
  forget: (domain: string) => boolean
  setState: (domain: string, state: FoundState) => boolean
  list: () => readonly FoundDomain[]
  /** The carrier a tab on the person's own proxy is on now, or undefined while no address is set. */
  proxyCarrier: () => FoundCarrier | undefined
  /** The name router's sets, and the path it gives each of `hosts`. */
  table: (...hosts: string[]) => { readonly snapshot: NameRouterSnapshot, readonly paths: Readonly<Record<string, NamePath>> }
}

declare global {
  // Undefined except inside a process this seam was installed in.
  var __orivonDevFoundDomains: FoundDomainsSeam | undefined
}

/** Installs the seam when this is a test build. */
export function installFoundDomainsSeam (service: FoundDomainsService): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevFoundDomains = {
    record: service.record,
    forget: service.forget,
    setState: service.setState,
    list: service.list,
    proxyCarrier: service.proxyCarrier,
    table: (...hosts) => ({ snapshot: NAME_ROUTER.snapshot(), paths: Object.fromEntries(hosts.map((host) => [host, NAME_ROUTER.pathOf(host)])) })
  }
}
