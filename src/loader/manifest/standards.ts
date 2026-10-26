// `Manifest.standards` (contracts/manifest.ts carries the meaning): the standard codes a site expects to
// ask for through `orivon.use`. Each is held to the grammar `orivon.use` checks, so a code that could never
// be asked for is refused here. More codes than `INTEGRATION_LIMITS.standards` makes the loader ignore the
// whole field and say so.

import { INTEGRATION_LIMITS } from '../../contracts/index.js'
import { checkStandardCode, present, stringList } from './integration-values.js'
import type { Fields } from './integration-values.js'
import { describeValue, reject } from './manifest.js'

export interface StandardsRead {
  readonly standards: readonly string[] | undefined
  readonly ignored: readonly string[]
}

export function readStandards (manifest: Fields): StandardsRead {
  const raw = present(manifest, 'standards')
  if (Array.isArray(raw) && raw.length > INTEGRATION_LIMITS.standards) {
    return { standards: undefined, ignored: [`standards has ${String(raw.length)} codes, more than the ${String(INTEGRATION_LIMITS.standards)} allowed: the whole field is ignored`] }
  }
  if (raw !== undefined && !Array.isArray(raw)) reject(`standards must be an array, got ${describeValue(raw)}`)
  return { standards: stringList(manifest, '', 'standards', checkStandardCode, false, INTEGRATION_LIMITS.standards), ignored: [] }
}
