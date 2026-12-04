// Lets an end-to-end spec describe the built-ins a build ships, install a row, mark rows as turned off by Orivon, and read the registry
// back, from Node code already in the process (Playwright's `evaluate()`). A spec needs a controlled set of built-ins to
// prove what the Integrations page does with them; the ones a build ships are the browser's own. Never wired to a page, an IPC channel or a preload, and compiled
// out of an ordinary build: the same flag and reasoning as ./dev-grant.ts. scripts/guards/dev-grant-absent.mjs looks for
// `__orivonDevIntegrations`.
import type { IntegrationWidget } from '../../contracts/index.js'
import { addWidget, setState } from '../../integrations/registry-edit.js'
import type { NewBuiltIn, NewInstalled } from '../../integrations/registry-edit.js'
import type { IntegrationGrantItem } from '../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** The providers of the standards, added to and read, so a spec can see who answers a code for a caller. */
export interface DevRoutingHook {
  /** Adds a provider of a module code that answers with its own id. */
  addProvider: (id: string, code: string) => void
  /** Makes the provider the one that answers for the row. */
  bind: (rowId: string, providerId: string) => void
  /** The ids of the providers that answer `code` for `caller`, in order. */
  answering: (code: string, caller?: string) => string[]
}

export interface DevIntegrationsHook {
  /** Describes built-ins as the browser does at start: a row already there keeps the person's choices. */
  seedBuiltIns: (builtIns: readonly NewBuiltIn[]) => void
  entries: () => readonly IntegrationEntry[]
  /** Adds the widget a site offers as the person's Add would, without reading the site's manifest (a loopback site cannot be read). Returns whether the row was added. */
  addWidget: (origin: string, widget: IntegrationWidget) => boolean
  /** Installs a row as the last step of an install does, and answers whether the registry took it. */
  install: (row: NewInstalled) => boolean
  /** Sets one grant item of an installed row's record, as the person's answer at the install question does, adding it when the record lacks it; false when the row or its record is not there. */
  setGrantItem: (id: string, item: IntegrationGrantItem) => boolean
  /** Present once the standards have started. */
  routing?: DevRoutingHook
  /** Switches a row off as the person's own switch does, so nothing it provides is answered from it; true when it was done. */
  switchOff: (id: string, key: string) => boolean
  /** Switches a row on as the person's own switch does; true when it was done. */
  switchOn: (id: string, key: string) => boolean
  /** Marks rows as Orivon turned them off, by id with the reason, as a revocation list would; replaces the earlier marks. */
  turnOff: (reasons: Readonly<Record<string, string>>) => void
}

const turnedOff = new Map<string, string>()

/** Why a spec marked a row as turned off by Orivon; always undefined in a build without the seam. */
export function devTurnedOffOf (entry: Pick<IntegrationEntry, 'id'>): string | undefined {
  return SEAM_ENABLED ? turnedOff.get(entry.id) : undefined
}

declare global {
  var __orivonDevIntegrations: DevIntegrationsHook | undefined
}

function setGrantItem (service: IntegrationsService, id: string, item: IntegrationGrantItem): boolean {
  const principal = service.entries().find((entry) => entry.id === id)?.principal
  const record = principal === undefined ? undefined : service.grants.get(principal)
  if (record === undefined) return false
  service.grants.put({ ...record, grants: [...record.grants.filter((each) => each.id !== item.id), item] })
  return true
}

export function devIntegrationsHook (service: IntegrationsService): DevIntegrationsHook {
  return {
    seedBuiltIns: (builtIns) => { service.seedBuiltIns(builtIns) },
    entries: () => service.entries(),
    addWidget: (origin, widget) => service.change((entries) => addWidget(entries, { origin, widget, installedAt: Date.now() })).ok,
    switchOff: (id, key) => service.change((entries) => setState(entries, { id, key }, 'off')).ok,
    switchOn: (id, key) => service.change((entries) => setState(entries, { id, key }, 'on')).ok,
    install: (row) => service.install(row).ok,
    setGrantItem: (id, item) => setGrantItem(service, id, item),
    turnOff: (reasons) => {
      turnedOff.clear()
      for (const [id, reason] of Object.entries(reasons)) turnedOff.set(id, reason)
    }
  }
}

/** Puts the hook on `globalThis` in a build that carries the seam. */
export function exposeIntegrationsForTests (service: IntegrationsService): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevIntegrations = devIntegrationsHook(service)
}

/** Gives the hook the providers of the standards, once they exist. Nothing happens in a build without the seam. */
export function exposeRoutingForTests (routing: DevRoutingHook): void {
  if (!SEAM_ENABLED || globalThis.__orivonDevIntegrations === undefined) return
  globalThis.__orivonDevIntegrations.routing = routing
}
