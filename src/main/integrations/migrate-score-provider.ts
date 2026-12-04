// Brings the Web3 Score provider a profile's settings file held (`web3.scoreProvider`, which the registry of integrations
// replaced) into the registry, at each start while the file still holds it. A custom address becomes the installed
// "Your provider", the only provider on, and the official one stays installed, off; an empty one turns the official provider
// off; the official address changes nothing. The official provider is the Web3 Score provider of a package the build lists: a row whose origin the list pairs with a
// package, or an address such a package declares, read from the build's files because a private window's registry holds no row it keeps out. The migration runs once the
// build's packages are added, so their rows are in the registry. The key leaves the file once the registry keeps the result across a restart.
import type { Integration } from '../../contracts/index.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import { setState } from '../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import { findEntry } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { declarationHashOf } from '../../loader/manifest/integrations.js'
import type { ScoreSource } from '../../trust/score-mix.js'
import { parseOmniboxInput } from '../browsing/omnibox.js'
import { providerBase } from '../browsing/score-provider-client.js'
import { SCORE_KEY } from './builtins/scores.js'
import { parseInstalledEntries, serializeInstalled } from './entry-codec.js'
import type { IntegrationsService } from './integrations-service.js'
import { isKept } from './registry-store.js'

/** The id of the declaration that stands for the address the person once typed. */
export const YOUR_PROVIDER_DECLARATION = 'your-provider'
const YOUR_PROVIDER_NAME = 'Your provider'

/** What the settings store offers for a key it no longer owns. */
export interface RetiredScoreProvider {
  readonly retiredValue: (key: 'web3.scoreProvider') => unknown
  readonly dropRetired: (key: 'web3.scoreProvider') => void
}

/** How the build's list of packets is read. */
export interface ListedPackages {
  /** Whether the build's list pairs `origin` with a package it carries. */
  readonly holds: (origin: string) => boolean
  /** What those packages declare, read from their files. */
  readonly declarations: readonly Integration[]
}

export interface ScoreMigrationDeps {
  readonly service: IntegrationsService
  readonly settings: RetiredScoreProvider
  readonly listed: ListedPackages
  readonly isDevEthName: (host: string) => boolean
  readonly now?: () => number
  readonly log?: (message: string) => void
}

/**
 * What the start did: `none` the file held nothing to bring over, `default` it named the official provider, `off` it named
 * none, `custom` it named another, `refused` the registry could not take it, `private-session` a private window leaves the
 * registry alone and asks the providers the value names.
 */
export type ScoreMigration = 'none' | 'default' | 'off' | 'custom' | 'refused' | 'private-session'

export interface ScoreMigrationResult {
  readonly outcome: ScoreMigration
  /** A private session's own list of providers, worked out from the retired value; `undefined` leaves the registry's list. */
  readonly override?: ScoreSource[]
}

/** Whether the row would be read back from the files at the next start: kept at all, and a declaration the loader's reader still takes. */
function survivesRestart (row: IntegrationEntry): boolean {
  if (!isKept(row)) return false
  const written = JSON.parse(serializeInstalled([row])) as { entries: unknown }
  return parseInstalledEntries(written.entries).entries.length === 1
}

/** Every provider but `id` off, and `id` on. */
const onlyThisOne = (id: string) => (entries: readonly IntegrationEntry[]): RegistryEdit => {
  let current = entries
  for (const row of entries) {
    if (row.type !== 'web3-score' || row.key !== SCORE_KEY) continue
    const state = row.id === id ? 'on' : 'off'
    if (row.state === state) continue
    const changed = setState(current, row, state)
    if (!changed.ok) return changed
    current = changed.entries
  }
  return { ok: true, entries: current }
}

/** The rows of the official provider: those of a package the build lists. */
const officialRows = (entries: readonly IntegrationEntry[], listed: ListedPackages): IntegrationEntry[] =>
  entries.filter((row) => row.type === 'web3-score' && row.key === SCORE_KEY && row.origin !== undefined && listed.holds(row.origin))

const addressOf = (row: { readonly declaration?: Integration }): string[] => row.declaration?.type === 'web3-score' ? [row.declaration.address] : []

/** Whether two addresses are where one provider publishes: the same text, or the same base its files are read under (a content-addressed and an https form of one name read one). */
const sameAddress = (isDevEthName: (host: string) => boolean) => (a: string, b: string): boolean => a === b || (providerBase(a, isDevEthName) !== undefined && providerBase(a, isDevEthName) === providerBase(b, isDevEthName))

/**
 * Whether `address` is where an official provider publishes: a row of the registry that belongs to a package the build lists, or an address such a package declares
 * that a private session's registry lacks because the person kept it out of private windows, which a value naming it must not bring back.
 */
const isOfficialAddress = (entries: readonly IntegrationEntry[], listed: ListedPackages, address: string, isDevEthName: (host: string) => boolean): boolean => {
  const same = sameAddress(isDevEthName)
  return officialRows(entries, listed).some((row) => addressOf(row).some((held) => same(held, address))) || listed.declarations.some((declaration) => addressOf({ declaration }).some((held) => same(held, address)))
}

/** Every official provider off. */
function turnOfficialOff (service: IntegrationsService, listed: ListedPackages): boolean {
  return officialRows(service.entries(), listed).every((row) => row.state === 'off' || service.change((entries) => setState(entries, row, 'off')).ok)
}

function installYourProvider (deps: ScoreMigrationDeps, address: string): IntegrationEntry | undefined {
  const { service } = deps
  const parsed = parseOmniboxInput(address, deps.isDevEthName)
  const origin = parsed.kind === 'url' ? originFromUrl(parsed.url) : null
  if (origin === null) return undefined
  const declaration: Integration = { type: 'web3-score', id: YOUR_PROVIDER_DECLARATION, name: YOUR_PROVIDER_NAME, address }
  const id = `${origin}#${YOUR_PROVIDER_DECLARATION}`
  const held = findEntry(service.entries(), { id, key: SCORE_KEY })
  // An origin can host another address than the one installed (every ipfs:// address shares one), so a row for another address makes way.
  if (held?.declaration?.type === 'web3-score' && held.declaration.address !== address && !service.uninstall(id).ok) return undefined
  if (held === undefined || held.declaration?.type !== 'web3-score' || held.declaration.address !== address) {
    const installed = service.install({ builtIn: false, origin, declaration, declarationHash: declarationHashOf(declaration), key: SCORE_KEY, installedAt: (deps.now ?? Date.now)() })
    if (!installed.ok) return undefined
  }
  if (!service.change(onlyThisOne(id)).ok || !service.setPrivateWindows(id, true).ok) return undefined
  return findEntry(service.entries(), { id, key: SCORE_KEY })
}

/** The providers a private session asks, from the value the profile's file holds: none, the registry's list, or the one address. */
function privateOverride (entries: readonly IntegrationEntry[], listed: ListedPackages, isDevEthName: (host: string) => boolean, value: unknown): ScoreSource[] | undefined {
  if (typeof value !== 'string') return undefined
  const address = value.trim()
  if (isOfficialAddress(entries, listed, address, isDevEthName)) return undefined
  if (address === '') return []
  const origin = originFromUrl(address)
  return [{ id: `${origin ?? address}#${YOUR_PROVIDER_DECLARATION}`, name: YOUR_PROVIDER_NAME, address }]
}

/** The state of every provider row, to tell a change the person makes from the ones the migration made. */
const scoreRowsOf = (service: IntegrationsService): string => JSON.stringify(service.entries().filter((row) => row.type === 'web3-score').map((row) => [row.id, row.key, row.state]))

/** The person taking the list over in the registry ends the key's hold on it: the next start must not reset their choice. */
function releaseOnFirstChange (deps: ScoreMigrationDeps): void {
  const { service, settings } = deps
  const after = scoreRowsOf(service)
  const stop = service.onChange(() => {
    if (scoreRowsOf(service) === after) return
    stop()
    settings.dropRetired('web3.scoreProvider')
  })
}

export function migrateScoreProvider (deps: ScoreMigrationDeps): ScoreMigrationResult {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  const { service, settings } = deps
  const value = settings.retiredValue('web3.scoreProvider')
  if (service.privateSession) {
    const override = value === undefined ? undefined : privateOverride(service.entries(), deps.listed, deps.isDevEthName, value)
    return override === undefined ? { outcome: 'private-session' } : { outcome: 'private-session', override }
  }
  if (value === undefined) return { outcome: 'none' }
  const address = typeof value === 'string' ? value.trim() : undefined
  if (address === undefined) {
    settings.dropRetired('web3.scoreProvider')
    return { outcome: 'none' }
  }
  if (isOfficialAddress(service.entries(), deps.listed, address, deps.isDevEthName)) {
    settings.dropRetired('web3.scoreProvider')
    return { outcome: 'default' }
  }
  if (address === '') {
    // With no row of a listed package there is nothing to turn off yet (its packet is not added, or the registry cannot be written): the key stays, and the person's first change to the list ends its hold.
    if (officialRows(service.entries(), deps.listed).length === 0) {
      releaseOnFirstChange(deps)
      return { outcome: 'refused' }
    }
    if (!turnOfficialOff(service, deps.listed)) return { outcome: 'refused' }
    settings.dropRetired('web3.scoreProvider')
    return { outcome: 'off' }
  }
  const row = installYourProvider(deps, address)
  if (row === undefined) {
    log('[integrations] the Web3 Score provider the settings file names could not be brought into the registry')
    return { outcome: 'refused' }
  }
  if (survivesRestart(row)) settings.dropRetired('web3.scoreProvider')
  else releaseOnFirstChange(deps)
  return { outcome: 'custom' }
}
