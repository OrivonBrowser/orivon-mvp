// What a start brings into the registry of integrations from what an earlier version kept, once the start's pass has added the
// packages the build carries: their rows are what it is brought into. Run before the pass, the Web3 Score migration would release
// the person's earlier provider choice on the registry's first change, which the pass itself would be. Web pages and the payments left
// in flight wait for it, never longer than the bound: a pass that reaches the bound leaves them running, after the modes kept for
// earlier rows, which rows that land later also take, are given. The provider, the load order and the earlier settings still wait for
// the pass, however long: the provider for the reason above, and the other two after it because a setting yields to the order.
// A browser that is quitting brings nothing and resumes nothing.
import { holdWebContent, webContentReady } from '../startup/web-ready.js'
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

/** The longest web pages wait for the packages' first pass, in a start whose pass never ends; the pass goes on in the background. Provisional. */
export const PACKETS_WEB_WAIT_MS = 20_000

export interface AtFirstPass {
  /** The boot has read its stores. */
  readonly read: Promise<unknown>
  readonly firstPass: Promise<unknown> | undefined
  /** All that was kept (`bringKeptSettings`), into the rows the pass added. */
  readonly bring: () => void
  /** What of it holds without the pass: the modes kept for earlier rows. */
  readonly bringModes: () => void
  readonly quitting: () => boolean
}

/**
 * Holds the gate on web pages for the pass and for `bring`. Settles, and never rejects, when `bring` has run or the gate has opened without it,
 * whichever is first.
 */
export async function bringAtFirstPass ({ read, firstPass, bring, bringModes, quitting }: AtFirstPass): Promise<void> {
  let brought = false
  const done = afterFirstPass(read, firstPass, () => {
    brought = true
    if (!quitting()) bring()
  })
  holdWebContent('the packages this browser carries', done, PACKETS_WEB_WAIT_MS)
  const gaveUp = webContentReady().then(async () => {
    await afterFirstPass(read, undefined, () => { if (!brought && !quitting()) bringModes() })
  })
  await Promise.race([done, gaveUp])
}

/** Calls `resume` once `brought` settles, unless the browser is quitting by then. */
export async function resumeOnceBrought (brought: Promise<void>, quitting: () => boolean, resume: () => void): Promise<void> {
  await brought
  if (quitting()) return
  try {
    resume()
  } catch (error) {
    console.error('[integrations] resuming the payments failed:', error)
  }
}
