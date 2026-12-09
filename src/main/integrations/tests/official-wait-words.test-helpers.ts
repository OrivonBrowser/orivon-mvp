import { createStandardRegistry } from '../../../standards/registry.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'

const view = createStandardRegistry(OFFICIAL_MODULES).asView()

/** The official modules, as the running browser reads them for the words of what waits on a code (`HealthSources.waitWordsOf`). */
export const officialWaitWords = (code: string): StandardModule | undefined => view.lookup(code) ?? undefined
