// What counts as using a package, said once: one of its integrations answered a call the browser asked of it, or its package page opened. A call
// is a page's use of a code, a name or an address the integration serves (`orivon.use`), the address of a protocol it serves (the verifier host asks
// the row through the same router), and each is the standards' router noting that the provider answered in the shape the standard defines
// (`ProviderOutcomes.answered`). An integration with no host of its own (a search engine, a link handler) is never asked a call, so such a package
// shows use only by its page. This file maps those events to the package's name and tells the usage statistics; the statistics keep one day at most
// per UTC day (`src/telemetry/packages.ts`) and decide whether the package is one they count.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { originOfRow } from './package-names.js'
import type { PackageNames } from './package-names.js'

/** A provider or a page that was just noted is not looked up again for this long: a package that answers many calls a second costs one look in the registry a minute. */
export const FORWARD_EVERY_MS = 60_000
/** The most providers and pages remembered as just noted. */
const MAX_NOTED = 512

export interface PackageUseWatch {
  readonly entries: () => readonly IntegrationEntry[]
  readonly names: () => Pick<PackageNames, 'of'> | undefined
  /** Tells the statistics a package was used. */
  readonly note: (name: string) => void
  readonly now?: () => number
}

export interface PackageUse {
  /** A provider the router asked answered in the shape the standard defines: an integration's principal, or any other provider's id. */
  readonly answered: (providerId: string) => void
  /** The page of the package called `name` opened. */
  readonly pageOpened: (name: string) => void
}

export function createPackageUse (watch: PackageUseWatch): PackageUse {
  const now = watch.now ?? Date.now
  const noted = new Map<string, number>()
  /** True when `key` was noted lately; otherwise notes it now. */
  const lately = (key: string): boolean => {
    const at = now()
    const last = noted.get(key)
    if (last !== undefined && at - last < FORWARD_EVERY_MS) return true
    noted.delete(key)
    noted.set(key, at)
    if (noted.size > MAX_NOTED) noted.delete(noted.keys().next().value as string)
    return false
  }
  return {
    answered: (providerId) => {
      if (lately(`call:${providerId}`)) return
      const entry = watch.entries().find((row) => row.principal === providerId)
      const origin = entry === undefined ? undefined : originOfRow(entry)
      const name = origin === undefined ? undefined : watch.names()?.of(origin)?.name
      if (name !== undefined) watch.note(name)
    },
    pageOpened: (name) => { if (!lately(`page:${name}`)) watch.note(name) }
  }
}

let current: PackageUse | undefined

/** The usage statistics start listening (a process that runs none never calls this, and the two functions below do nothing). */
export function watchPackageUse (watch: PackageUseWatch): void {
  current = createPackageUse(watch)
}

export function packageAnswered (providerId: string): void {
  current?.answered(providerId)
}

export function packageGuiOpened (name: string): void {
  current?.pageOpened(name)
}
