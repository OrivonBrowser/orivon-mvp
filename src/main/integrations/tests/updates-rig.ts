// An install and its updates over the install rig: the same site, registry, ledger and question script, with a publisher that
// answers what a test sets, and hosts that only record that they were stopped.
import { vi } from 'vitest'
import type { Mock } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import type { PublisherRead } from '../../../integrations/publisher.js'
import { createInstallRunner } from '../install-runner.js'
import type { InstallRunDeps, InstallRunner } from '../install-runner.js'
import { createIntegrationUpdates } from '../integration-updates.js'
import type { IntegrationUpdates, UpdateExtras } from '../integration-updates.js'
import { createTurns } from '../turns.js'
import { createUpdateKept } from '../update-kept.js'
import type { UpdateKept } from '../update-kept.js'
import type { Rig } from './install-rig.js'

export interface UpdatesRig {
  readonly updates: IntegrationUpdates
  readonly runner: InstallRunner
  readonly kept: UpdateKept
  readonly sleep: Mock<(principal: Principal) => Promise<void>>
  readonly end: Mock<(principal: Principal) => Promise<void>>
  readonly relaunch: Mock<() => Promise<void>>
  readonly publisher: Mock<() => Promise<PublisherRead>>
  /** What the publisher is read as from now on. */
  readonly publishes: (read: PublisherRead) => void
}

export const ens = (owner: string, key?: string): PublisherRead => ({ ok: true, publisher: { kind: 'owner', owner, ...(key === undefined ? {} : { key }) } })
/** A publisher read of a DNS name whose DNSLink names an IPNS key, as the reader makes it: unproven, with no block. */
export const dnslink = (key: string): PublisherRead => ({ ok: true, publisher: { kind: 'dnslink', key } })
export const ALICE = `0x${'a1'.repeat(20)}`
export const BOB = `0x${'b2'.repeat(20)}`

export function updatesRig (made: Rig, over: { readonly extras?: Partial<UpdateExtras>, readonly skipRunnableGate?: boolean, readonly publisher?: false, readonly ask?: InstallRunDeps['ask'], readonly nodes?: InstallRunDeps['nodes'], readonly replaceOffer?: InstallRunDeps['replaceOffer'], readonly systemApp?: InstallRunDeps['systemApp'], readonly addedByBuild?: InstallRunDeps['addedByBuild'], readonly invokeFor?: InstallRunDeps['invokeFor'] } = {}): UpdatesRig {
  let current: PublisherRead = { ok: true, publisher: { kind: 'unobservable' } }
  const publisher = vi.fn(async () => current)
  const sleep = vi.fn(async (_principal: Principal) => {})
  const end = vi.fn(async (_principal: Principal) => {})
  const relaunch = vi.fn(async () => {})
  const kept = createUpdateKept({ userData: undefined, log: () => {} })
  const turns = createTurns()
  const extras: UpdateExtras = { hosts: { sleep, end }, relaunch, publisher, kept, paused: () => false, ...over.extras }
  const deps = { ...made.deps, ...(over.ask === undefined ? {} : { ask: over.ask }), ...(over.nodes === undefined ? {} : { nodes: over.nodes }), ...(over.replaceOffer === undefined ? {} : { replaceOffer: over.replaceOffer }), ...(over.systemApp === undefined ? {} : { systemApp: over.systemApp }), ...(over.addedByBuild === undefined ? {} : { addedByBuild: over.addedByBuild }), ...(over.invokeFor === undefined ? {} : { invokeFor: over.invokeFor }), ...(over.publisher === false ? {} : { publisher }), ...(over.skipRunnableGate === true ? { skipRunnableGate: true } : {}) }
  const updates = createIntegrationUpdates({ ...deps, ...extras }, turns)
  return { updates, runner: createInstallRunner({ ...deps, updates }, turns), kept, sleep, end, relaunch, publisher, publishes: (read) => { current = read } }
}
