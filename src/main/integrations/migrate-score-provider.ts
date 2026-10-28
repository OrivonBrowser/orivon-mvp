// Brings the Web3 Score provider a profile's settings file held (`web3.scoreProvider`, which the registry of integrations
// replaced) into the registry, at each start while the file still holds it. A custom address becomes the installed
// "Your provider", the only provider on, and the official one stays installed, off; an empty one turns the official provider
// off; the official address changes nothing. The key leaves the file once the registry keeps the result across a restart.
import type { Integration } from '../../contracts/index.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import { setState } from '../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import { findEntry } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { declarationHashOf } from '../../loader/manifest/integrations.js'
import { parseOmniboxInput } from '../browsing/omnibox.js'
import { ATTILA_ADDRESS, ATTILA_ID, SCORE_KEY } from './builtins/scores.js'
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

export interface ScoreMigrationDeps {
  readonly service: IntegrationsService
  readonly settings: RetiredScoreProvider
  readonly isDevEthName: (host: string) => boolean
  readonly now?: () => number
  readonly log?: (message: string) => void
}

/**
 * What the start did: `none` the file held nothing to bring over, `default` it named the official provider, `off` it named
 * none, `custom` it named another, `refused` the registry could not take it, `private-session` a private window leaves the
 * registry as the profile made it.
 */
export type ScoreMigration = 'none' | 'default' | 'off' | 'custom' | 'refused' | 'private-session'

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

function turnAttilaOff (service: IntegrationsService): boolean {
  const attila = findEntry(service.entries(), { id: ATTILA_ID, key: SCORE_KEY })
  return attila === undefined || attila.state === 'off' || service.change((entries) => setState(entries, attila, 'off')).ok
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

export function migrateScoreProvider (deps: ScoreMigrationDeps): ScoreMigration {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  const { service, settings } = deps
  if (service.privateSession) return 'private-session'
  const value = settings.retiredValue('web3.scoreProvider')
  if (value === undefined) return 'none'
  const address = typeof value === 'string' ? value.trim() : undefined
  if (address === undefined) {
    settings.dropRetired('web3.scoreProvider')
    return 'none'
  }
  if (address === ATTILA_ADDRESS) {
    settings.dropRetired('web3.scoreProvider')
    return 'default'
  }
  if (address === '') {
    if (!turnAttilaOff(service)) return 'refused'
    settings.dropRetired('web3.scoreProvider')
    return 'off'
  }
  const row = installYourProvider(deps, address)
  if (row === undefined) {
    log('[integrations] the Web3 Score provider the settings file names could not be brought into the registry')
    return 'refused'
  }
  if (survivesRestart(row)) settings.dropRetired('web3.scoreProvider')
  return 'custom'
}
