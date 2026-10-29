// Test builds only: lets an end-to-end spec read the catalogue feeds now and do what a Health card's 'Find one' does, which
// only the pages of the Integrations screen reach otherwise. Reachable only from Node code already running in this
// process (Playwright's ElectronApplication.evaluate()), never from a renderer-reachable surface, and absent from an
// ordinary build: same gate and reasoning as ../shell/question/question-test-hook.ts.
import type { SubsystemContext } from '../registry.js'
import type { CatalogueService } from './catalogue-service.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface CatalogueTestHook {
  /** Reads the feeds the catalogue rows name that are not held yet, and settles when that is done. */
  readonly refresh: () => Promise<void>
  /** The code a row's Health card would offer 'Find one' for: the code of its needs-setup state, else undefined. */
  readonly cardCode: (entryId: string) => string | undefined
  /** The entries the sheet would list for `code`, with the level each was rated at, as the catalogue offers them. */
  readonly candidates: (code: string) => Promise<ReadonlyArray<{ readonly name: string, readonly address: string, readonly level: number | null | undefined }>>
  /** What the card's 'Find one' does for `code`: shows the missing-provider sheet, and settles when the person has answered it. */
  readonly findOne: (code: string) => Promise<void>
}

declare global {
  // Undefined except inside a process this hook was installed in.
  var __orivonDevCatalogue: CatalogueTestHook | undefined
}

export function installCatalogueTestHook (ctx: SubsystemContext, service: CatalogueService): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevCatalogue = {
    refresh: async () => { await service.refresh() },
    cardCode: (entryId) => {
      const entry = ctx.integrations?.entries().find((candidate) => candidate.id === entryId)
      const health = entry === undefined ? undefined : ctx.integrationHealth?.healthOf(entry)
      return health?.status === 'needs-setup' ? health.code : undefined
    },
    candidates: async (code) => (await service.candidates({ code })).map((candidate) => ({ name: candidate.entry.name, address: candidate.entry.address, level: candidate.level })),
    findOne: async (code) => { await service.findOne(code) }
  }
}
