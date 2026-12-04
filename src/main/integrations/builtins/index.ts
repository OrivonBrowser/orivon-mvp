// The integrations this build ships, described once and registered at each start. A feature that ships a built-in appends
// its source to BUILTIN_SOURCES, one line each.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { networkNodeRows } from '../../network-nodes/builtins.js'
import { sqliteLibrarySource } from '../../libraries/builtin-sqlite.js'
import { accountSource, addressListSource, cryptoSource } from '../../wallet/builtins.js'
import { aiAgentSource } from './ai-agent.js'
import { catalogueSource } from './catalogue.js'
import { dashboardSource } from './dashboard.js'
import { engineRowsSource } from './engine.js'
import { linkSchemesSource } from './link-schemes.js'
import { loadingGapsSource, loadingSource } from './loading.js'
import { withMarks } from './marks.js'
import { nameResolutionSource } from './name-resolution.js'
import { networkNodesSource } from './network-nodes.js'
import { nodesSource } from './nodes.js'
import { passwordsSource } from './passwords.js'
import { packagedNodesSource } from './packaged-nodes.js'
import { paymentsSource } from './payments.js'
import { protocolsSource } from './protocols.js'
import { scoresSource } from './scores.js'
import { searchSource } from './search.js'
import { standardsSource } from './standards.js'
import { tunnelsSource } from './tunnels.js'
import { uniswapSource } from './uniswap.js'

/** What a source may read when it describes its rows. */
export interface BuiltinEnv {
  /** The official Standard boundary modules. */
  readonly modules: readonly Pick<StandardModule, 'code' | 'title'>[]
  /** The schemes the registry holds a row for besides the ones this build routes; read when the rows are described. */
  readonly linkSchemes?: () => readonly string[]
  /** The namespaces the registry holds a name resolver row for besides the ones this build routes; read when the rows are described. */
  readonly nameKeys?: () => readonly string[]
}

/** The rows one feature ships. Pure: it reads `env` and the rows the sources before it described, and nothing else. */
export type BuiltinSource = (env: BuiltinEnv, described: readonly NewBuiltIn[]) => readonly NewBuiltIn[]

export const BUILTIN_SOURCES: readonly BuiltinSource[] = [
  networkNodesSource,
  nodesSource,
  packagedNodesSource,
  networkNodeRows,
  nameResolutionSource,
  engineRowsSource,
  tunnelsSource,
  loadingSource,
  loadingGapsSource,
  dashboardSource,
  catalogueSource,
  searchSource,
  standardsSource,
  scoresSource,
  linkSchemesSource,
  sqliteLibrarySource,
  accountSource,
  cryptoSource,
  addressListSource,
  passwordsSource,
  paymentsSource,
  uniswapSource,
  aiAgentSource,
  protocolsSource
]

/** Every row this build ships, in the order the sources are listed, each with the mark it shows (`marks.ts`). */
export function describeBuiltins (env: BuiltinEnv): NewBuiltIn[] {
  const rows: NewBuiltIn[] = []
  for (const source of BUILTIN_SOURCES) rows.push(...source(env, rows))
  return withMarks(rows)
}
