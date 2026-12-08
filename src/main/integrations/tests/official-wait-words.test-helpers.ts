import { createStandardRegistry } from '../../../standards/registry.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'

const view = createStandardRegistry(OFFICIAL_MODULES).asView()

/** The words the official modules give for what waits on a code, as the running browser reads them (`HealthSources.waitWordsOf`). */
export const officialWaitWords = (code: string): string | undefined => view.lookup(code)?.waitWords
