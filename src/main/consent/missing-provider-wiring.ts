// Builds the missing-provider sheet over this process's broker and standards. The sheet after an Allow
// (`code-grant-subsystem.ts`) and the one `ctx.catalogue.findOne` opens for a code alone (`../integrations/catalogue-subsystem.ts`;
// in this build only the test hook calls it) are two of it over the same facts: it holds no state of its own.
import type { SubsystemContext } from '../registry.js'
import { askCaller, watchCaller } from './ask-caller.js'
import { codeFactsOf } from './code-grant-facts.js'
import { createMissingProviderSheet } from './missing-provider-sheet.js'
import type { MissingProviderSheet, SheetEntrySource } from './missing-provider-sheet.js'

/** The sheet, or undefined while the broker or the standards are not published. The tabs are read when a sheet is answered, not now: the shell is built after this runs. */
export function missingProviderSheetFor (ctx: SubsystemContext, sources: readonly SheetEntrySource[]): MissingProviderSheet | undefined {
  const { broker, standards } = ctx
  if (broker === undefined || standards === undefined) return undefined
  const factsOf = codeFactsOf(standards)
  return createMissingProviderSheet({
    granted: (origin) => broker.use.granted(origin),
    hasProvider: (code, principal) => standards.useRouter.hasProvider(code, principal),
    titleOf: (code) => factsOf(code)?.title,
    ask: askCaller,
    watch: watchCaller,
    openTab: (url, caller) => { ctx.openTabs?.open(url, caller?.contents?.()) },
    isPrivate: ctx.privateSession,
    sources,
    report: (message, error) => { console.error(`[consent] ${message}:`, error) }
  })
}
