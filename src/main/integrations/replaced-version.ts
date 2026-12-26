// What a version of a package that takes the place of another from a different origin takes over from it: the name, the place and state of each row, the providers
// chosen for each integration, and the addresses the person's connected sites hold, which it may not move.
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import { placesOf } from '../../integrations/registry-replace.js'
import type { RowPlace } from '../../integrations/registry-replace.js'
import type { InstallPlan, InstallPlanDeps, PlanItem } from './install-plan.js'
import type { IntegrationsService } from './integrations-service.js'
import type { CheckDeps } from './item-run-checks.js'
import { liveOriginsOf } from './package-names.js'
import { withoutOrigin } from './package-replace.js'
import type { RunRefusal } from './run-refusals.js'
import { addressesBefore } from './update-apply.js'
import type { ApplyDeps } from './update-apply.js'
import { installedOf } from './update-plan.js'
import { relisted } from './update-record.js'

/** The rows of a version of the package, and the providers chosen for each of its integrations, by declaration id. */
export interface HeldVersion {
  readonly from: string
  readonly places: readonly RowPlace[]
  readonly providers: ReadonlyMap<string, IntegrationGrant['providerOverrides']>
}

export function heldVersion (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, from: string): HeldVersion {
  const providers = new Map(installedOf(integrations.entries(), from).flatMap((row) => {
    const record = integrations.grants.get(row.principal)
    return record === undefined ? [] : [[row.declaration.id, record.providerOverrides] as const]
  }))
  return { from, places: placesOf(integrations.entries(), from), providers }
}

/** `items` without those that moved on from a version held: they stand as the person left them, so nothing offers to take another's place for them. */
export const newToThePerson = (items: readonly PlanItem[], held: HeldVersion | undefined): readonly PlanItem[] =>
  held === undefined ? items : items.filter((item) => !held.places.some(({ row }) => row.id === `${held.from}#${item.declaration.id}`))

/**
 * The checks of an install that takes the place of the version at `plan.package.replaces`: that version neither clashes with this one nor is
 * overlooked, so a Crypto may not move an address a connected site holds.
 */
export async function checksBeside<D extends CheckDeps & Pick<ApplyDeps, 'addressesHeld'> & { readonly integrations: InstallPlanDeps['integrations'] & Pick<IntegrationsService, 'grants'> }> (deps: D, plan: InstallPlan, items: readonly PlanItem[]): Promise<D | { readonly refusal: RunRefusal }> {
  const from = plan.package?.replaces
  if (from === undefined) return deps
  const old = installedOf(deps.integrations.entries(), from)
  const addresses = await addressesBefore(deps as Pick<ApplyDeps, 'addressesHeld' | 'integrations'>, items.flatMap((next) => old.map((row) => ({ next, principal: row.principal }))))
  return 'refusal' in addresses ? addresses : { ...deps, integrations: withoutOrigin(deps.integrations, from), heldAddresses: addresses.held }
}

/** What the person is told when an Address list of `items` gives the connected sites other addresses than the version it takes the place of did; undefined when none does. */
export function listsMovedBeside (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, plan: InstallPlan, items: readonly PlanItem[], lists: Parameters<typeof relisted>[2]): string | undefined {
  const from = plan.package?.replaces
  if (from === undefined) return undefined
  const old = installedOf(integrations.entries(), from)
  return relisted((principal) => integrations.grants.get(principal), items.flatMap((next) => old.filter((row) => row.declaration.id === next.declaration.id).map(({ principal }) => ({ id: next.id, principal, next }))), lists)?.words
}

/** Keeps the name the plan's site holds for its package, and answers what puts the list back; undefined when it cannot be kept, which refuses the install. */
export function keepPackage (deps: Pick<InstallPlanDeps, 'packageNames' | 'integrations'>, plan: InstallPlan): (() => void) | undefined {
  if (plan.package === undefined) return undefined
  const live = liveOriginsOf(deps.integrations).has
  const { record, replaces } = plan.package
  // The version being replaced holds the name no longer.
  return deps.packageNames.keep(record, replaces === undefined ? live : (origin) => origin !== replaces && live(origin))
}

/** Whether the package's name can be kept for the version offered. Asked before the version held is taken away, which is not put back: a list of names that cannot be written then leaves that version as it is. */
export function nameCanMove (deps: Parameters<typeof keepPackage>[0], plan: InstallPlan): boolean {
  if (plan.package?.replaces === undefined) return true
  const putBack = keepPackage(deps, plan)
  putBack?.()
  return putBack !== undefined
}
