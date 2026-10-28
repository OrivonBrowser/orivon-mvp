// The integrations this build ships, described once and registered at each start. A feature that ships a built-in appends
// its source to BUILTIN_SOURCES, one line each.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { dashboardSource } from './dashboard.js'
import { extensionsSource } from './extensions.js'
import type { ExtensionFacts } from './extensions.js'
import { linkSchemesSource } from './link-schemes.js'
import { loadingSource } from './loading.js'
import { nameResolutionSource } from './name-resolution.js'
import { networkNodesSource } from './network-nodes.js'
import { standardsSource } from './standards.js'
import { tunnelsSource } from './tunnels.js'

/** What a source may read when it describes its rows. */
export interface BuiltinEnv {
  /** A private session registers the rows it allows there, as its registry is a copy. */
  readonly privateSession: boolean
  /** The extensions installed in this profile. */
  readonly extensions: ExtensionFacts
  /** The official Standard boundary modules. */
  readonly modules: readonly Pick<StandardModule, 'code' | 'title'>[]
  /** The schemes the registry holds a row for besides the ones this build routes; read when the rows are described. */
  readonly linkSchemes?: () => readonly string[]
}

/** The rows one feature ships. Pure: it reads `env` and nothing else. */
export type BuiltinSource = (env: BuiltinEnv) => readonly NewBuiltIn[]

export const BUILTIN_SOURCES: readonly BuiltinSource[] = [
  networkNodesSource,
  nameResolutionSource,
  tunnelsSource,
  loadingSource,
  dashboardSource,
  extensionsSource,
  standardsSource,
  linkSchemesSource
]

/** Every row this build ships, in the order the sources are listed. */
export function describeBuiltins (env: BuiltinEnv): NewBuiltIn[] {
  return BUILTIN_SOURCES.flatMap((source) => source(env))
}
