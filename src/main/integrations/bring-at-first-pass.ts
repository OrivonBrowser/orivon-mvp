// What a start brings into the registry of integrations from what an earlier version kept, once the start's pass has added the
// packages the build carries: their rows are what it is brought into. Run before the pass, the Web3 Score migration would release
// the person's earlier provider choice on the registry's first change, which the pass itself would be.
import { isListedOrigin } from './listed-origins.js'
import { migrateCarriedSettings } from './migrate-carried-settings.js'
import { carryAndMigrateLoadOrder } from './migrate-load-order.js'
import { migrateScoreProvider } from './migrate-score-provider.js'
import type { RetiredScoreProvider, ScoreMigrationResult } from './migrate-score-provider.js'
import type { IntegrationInstall } from './integration-install.js'
import type { IntegrationsService } from './integrations-service.js'

export interface KeptSettingsDeps {
  readonly service: IntegrationsService
  readonly install: Pick<IntegrationInstall, 'packageNames' | 'listedDeclarations' | 'rowCarries'> | undefined
  readonly settings: Parameters<typeof carryAndMigrateLoadOrder>[0]['settings'] & Parameters<typeof migrateCarriedSettings>[0]['settings'] & RetiredScoreProvider
  readonly isDevEthName: (host: string) => boolean
}

/**
 * The Web3 Score provider the settings file held, then what the person kept for an earlier version's built-in rows (moved to the rows of the packets that took them
 * over), then the settings file's order if it still holds one, then the settings an earlier version kept: none undoes the one before it, unless the setting yields
 * to the order. Answers the providers a private session asks instead of the registry's.
 */
export function bringKeptSettings ({ service, install, settings, isDevEthName }: KeptSettingsDeps): ScoreMigrationResult['override'] {
  const listedNames = install?.packageNames
  const listed = { holds: (origin: string) => isListedOrigin(listedNames, origin), declarations: install?.listedDeclarations ?? [] }
  const { override } = migrateScoreProvider({ service, settings, listed, isDevEthName })
  const carries = install?.rowCarries ?? []
  const order = carryAndMigrateLoadOrder({ service, settings, carries })
  if (order !== 'refused') migrateCarriedSettings({ service, settings, carries, orderBrought: order === 'migrated' })
  return override
}

/** Runs `step` once `read` (the boot has read its stores) and the start's first pass have both ended. Settles after it, and never rejects. */
export async function afterFirstPass (read: Promise<unknown>, firstPass: Promise<unknown> | undefined, step: () => void): Promise<void> {
  try {
    await read
    await firstPass?.catch(() => {})
    step()
  } catch (error) {
    console.error('[integrations] what an earlier version kept was not brought into the registry:', error)
  }
}
