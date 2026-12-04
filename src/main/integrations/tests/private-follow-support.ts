// What the private-follow specs share: a profile and a private session over folders of their own, each with a broker whose ledger is the
// files of its folder. The Account is installed and granted in the profile as an install writes it, and the session is made of copies of
// the profile's files, its ledger rows included, then registered as a start registers every installed principal.
import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import { nodeLedgerStorage } from '../../../broker/grants/node-ledger-storage.js'
import { createBroker } from '../../../broker/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { AccountIntegration, CapabilityKind } from '../../../contracts/index.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { grantAtInstall } from '../principal-grants.js'
import { registerInstalledPrincipals } from '../principal-manifest.js'
import { followProfile, writePrivateSource } from '../private-follow.js'
import type { PrivateFollow } from '../private-follow.js'
import { GRANTS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR } from '../stored-file.js'
import { ORIGIN, grantFor, installed } from './support.js'

export const quiet = (): void => {}

/** An Account whose key is held on a device, which asks for what `capabilities` lists. */
export const accountOf = (id: string, capabilities: NonNullable<AccountIntegration['capabilities']>): AccountIntegration => ({
  type: 'account',
  id,
  name: id,
  descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]],
  capabilities
})

export interface Pair {
  readonly id: string
  readonly principal: string
  readonly profile: IntegrationsService
  readonly profileBroker: Broker
  readonly session: IntegrationsService
  readonly sessionBroker: Broker
  /** The follower of the profile, reading the session's broker. */
  readonly follow: () => PrivateFollow | undefined
  /** Whether the session's ledger holds `kind` for the Account. */
  readonly held: (kind: CapabilityKind) => boolean
}

/** Lets what a revoke runs after its synchronous part (the handles it closes) finish. */
export const settle = async (): Promise<void> => { await new Promise((resolve) => { setImmediate(resolve) }) }

/** The profile `from` with `account` installed, allowed in private windows and granted `accepted`; the private session `into` copied from it. */
export async function openPair (from: string, into: string, account: AccountIntegration, accepted: readonly CapabilityKind[]): Promise<Pair> {
  const id = `${ORIGIN}#${account.id}`
  const principal = integrationPrincipal(ORIGIN, account.id) ?? ''
  const profile = createIntegrationsService({ userData: from, privateSession: false, log: quiet })
  expect(profile.install(installed(account, 'account')).ok).toBe(true)
  expect(profile.setPrivateWindows(id, true).ok).toBe(true)
  profile.grants.put(grantFor(account, ORIGIN, { grants: [{ id: 'account', risk: 10, optional: false, on: true }] }))
  const profileBroker = createBroker(baseDeps({ ledgerStorage: nodeLedgerStorage(from) }))
  await grantAtInstall(profileBroker, principal, account, '1.0.0', accepted)

  mkdirSync(join(into, INTEGRATIONS_DIR), { recursive: true })
  for (const name of [INSTALLED_FILE, GRANTS_FILE]) copyFileSync(join(from, INTEGRATIONS_DIR, name), join(into, INTEGRATIONS_DIR, name))
  writePrivateSource(into, from)
  const rows = nodeLedgerStorage(from).readGrants(principal)
  if (rows !== undefined) nodeLedgerStorage(into).writeGrants(principal, rows)
  const session = createIntegrationsService({ userData: into, privateSession: true, log: quiet })
  const sessionBroker = createBroker(baseDeps({ ledgerStorage: nodeLedgerStorage(into) }))
  await registerInstalledPrincipals({ integrations: session, broker: sessionBroker })
  return {
    id,
    principal,
    profile,
    profileBroker,
    session,
    sessionBroker,
    follow: () => followProfile({ userData: into, integrations: session, ledger: () => sessionBroker, log: quiet }),
    held: (kind) => sessionBroker.app.grantedPatternsSync(principal, kind) !== undefined
  }
}
