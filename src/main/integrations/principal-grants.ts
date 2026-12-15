// What an install and an update write into the broker's one grant ledger for an integration's principal: the capability kinds the declaration
// lists, each bounded to the patterns the declaration names. The person's answer decides which kinds are granted, and the declaration the
// person was asked about decides what each may reach: the principal is registered from that declaration and no other (./principal-manifest.ts).
import type { Broker } from '../../broker/broker-contracts.js'
import type { Principal } from '../../broker/policy/principal.js'
import { patternSetFromCapabilities } from '../../broker/policy/manifest-patterns.js'
import type { CapabilityKind, Integration, Pattern } from '../../contracts/index.js'
import type { IntegrationGrantItem } from '../../integrations/grant-record.js'
import { grantChangedCapabilities } from '../consent/grant-changed-capabilities.js'
import { capabilityGrantId } from './planned-grants.js'
import { declaresCapabilities, principalManifest } from './principal-manifest.js'

/** The broker's members an install or an update writes a principal's kinds through. */
export type PrincipalBroker = Pick<Broker, 'registerApp' | 'grant' | 'forgetOrigin' | 'revokePersisted' | 'integrationPrincipalsWithKinds'> & { readonly app: Pick<Broker['app'], 'grants'> }

/** The kinds a declaration lists in `capabilities`. */
export const declaredKinds = (declaration: Integration): readonly CapabilityKind[] => Object.keys(patternSetFromCapabilities(declaration.capabilities ?? {})) as CapabilityKind[]

/** The kinds of `declaration` whose row the person answered yes to: a required row is always on in an answer, so every kind the question drew. */
export function acceptedKinds (declaration: Integration, answered: readonly IntegrationGrantItem[]): readonly CapabilityKind[] {
  return declaredKinds(declaration).filter((kind) => answered.some((row) => row.id === capabilityGrantId(kind) && row.on))
}

/**
 * Forgets what the ledger holds for `principal` from before, when it names the principal as holding a capability kind (stored or live), whatever the install's declaration lists.
 * `forgetOrigin` resolves when the disk would not delete a stored file, and a file left there is read back by the next `registerApp`: so the ledger is asked again, and
 * a principal it still names throws, which refuses the install as not saved. An install that meets none of its own leftovers asks the ledger once and changes nothing.
 */
export async function clearHeldKinds (broker: Pick<PrincipalBroker, 'forgetOrigin' | 'integrationPrincipalsWithKinds'>, principal: Principal): Promise<void> {
  if (!(await broker.integrationPrincipalsWithKinds()).includes(principal)) return
  await broker.forgetOrigin(principal)
  if ((await broker.integrationPrincipalsWithKinds()).includes(principal)) throw new Error('the capability kinds held for it from before could not be cleared')
}

/**
 * Writes an install's answer: the principal starts from nothing (a reinstall of a declaration that was removed holds none of what it held; `clearHeldKinds` has seen to
 * any kind a take-back left), is registered from the declaration, and is granted each accepted kind over exactly the patterns the declaration names. Nothing is written for
 * a declaration that lists no capabilities. Taken back, by the caller's undo, with `broker.forgetOrigin(principal)`.
 */
export async function grantAtInstall (broker: PrincipalBroker, principal: Principal, declaration: Integration, version: string, accepted: readonly CapabilityKind[]): Promise<void> {
  if (!declaresCapabilities(declaration)) return
  const manifest = principalManifest(declaration, version)
  await broker.forgetOrigin(principal)
  await broker.registerApp(principal, manifest)
  await grantChangedCapabilities(broker, principal, manifest, accepted)
}

/** What an update does to one principal's ledger entry. */
export interface PrincipalUpdate {
  readonly principal: Principal
  /** The declaration the person accepted, and the version its record held. */
  readonly installed: Integration
  readonly installedVersion: string
  /** The declaration the update moves to, and the version of the site's manifest it was read from. */
  readonly next: Integration
  readonly version: string
  /** The integration is another type now: what it held is forgotten and it holds what the answer accepted. */
  readonly typeChanged: boolean
  /** The kinds the update asked about again (widened by the subset rule), which are granted only when `accepted` holds them. */
  readonly asked: readonly CapabilityKind[]
  /** The kinds the person said yes to in this update's question. */
  readonly accepted: readonly CapabilityKind[]
}

/** Puts a principal's entry back to what it was before an update moved it; each step is tried, whatever the one before did. */
async function restoreEntry (broker: PrincipalBroker, update: PrincipalUpdate, before: readonly { readonly capability: CapabilityKind, readonly patterns: readonly Pattern[] }[]): Promise<void> {
  const { principal } = update
  const attempt = async (step: () => Promise<unknown>): Promise<void> => {
    try {
      await step()
    } catch (error) {
      console.warn(`[integrations] the grants of ${principal} were not put back: ${String(error)}`)
    }
  }
  await attempt(async () => { await broker.registerApp(principal, principalManifest(update.installed, update.installedVersion)) })
  for (const grant of before) await attempt(async () => { await broker.grant(principal, grant.capability, grant.patterns) })
  await attempt(async () => {
    for (const held of await broker.app.grants(principal)) {
      if (!before.some((grant) => grant.capability === held.capability)) await broker.revokePersisted(principal, held.capability)
    }
  })
}

/**
 * Moves a principal's ledger entry to the declaration an update accepted, after the person answered: the new manifest is registered, a kind the
 * declaration no longer lists is revoked, a kind that was asked about again is granted only as the person accepted it, and a kind held that was
 * not asked about is bounded to the new patterns, which are never wider than the ones held (a wider one is asked about). A change of type
 * forgets what was held first. Resolves to what puts the entry back to how it was, for an update that fails afterwards.
 */
export async function moveAtUpdate (broker: PrincipalBroker, update: PrincipalUpdate): Promise<() => Promise<void>> {
  const nothing = async (): Promise<void> => {}
  if (!declaresCapabilities(update.installed) && !declaresCapabilities(update.next)) return nothing
  const before = (await broker.app.grants(update.principal)).map(({ capability, patterns }) => ({ capability, patterns }))
  const manifest = principalManifest(update.next, update.version)
  const restore = async (): Promise<void> => { await restoreEntry(broker, update, before) }
  try {
    if (update.typeChanged) await broker.forgetOrigin(update.principal)
    await broker.registerApp(update.principal, manifest)
    const declared = declaredKinds(update.next)
    const held = update.typeChanged ? [] : before.map((grant) => grant.capability)
    for (const kind of held) if (!declared.includes(kind)) await broker.revokePersisted(update.principal, kind)
    const granted = declared.filter((kind) => update.accepted.includes(kind) || (held.includes(kind) && !update.asked.includes(kind)))
    await grantChangedCapabilities(broker, update.principal, manifest, granted)
  } catch (error) {
    await restore()
    throw error
  }
  return restore
}
