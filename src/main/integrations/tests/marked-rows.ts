// The rows the build ships that name a mark, as the registry holds them: the words an installed integration's name may not hold beside an icon of its own are read from these
// (`installed-icons.ts`), so a test that vets an icon against the build's built-ins seeds them.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { describeBuiltins } from '../builtins/index.js'
import { builtinEnv } from '../seed-builtins.js'

export const shippedMarkedRows = (): readonly NewBuiltIn[] => describeBuiltins(builtinEnv()).filter((row) => row.icon !== undefined)

/** The ids of the marks those rows name that stand for a service or a feature, as the vetting reads them. */
export const shippedMarkIds = (): readonly string[] => [...new Set(shippedMarkedRows().flatMap((row) => row.icon === undefined || row.type === 'library' ? [] : [row.icon]))]
