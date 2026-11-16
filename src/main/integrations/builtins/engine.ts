// The engine row of every group of name resolvers (shown as Orivon, tagged Built in engine): the browser's own networking, which answers every name no row above it did. One row for each
// namespace a name resolver is registered under, for the namespaces the browser's own resolvers serve, and for `*`, every other name, which always has one.
import { engineRowOf } from '../../../integrations/engine-order.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { OTHER_NAMES_KEY } from '../../../integrations/registry-model.js'
import { nameResolutionSource } from './name-resolution.js'
import type { BuiltinEnv } from './index.js'

export const engineRowsSource = (env: BuiltinEnv): readonly NewBuiltIn[] =>
  [...new Set([...nameResolutionSource().map((row) => row.key), OTHER_NAMES_KEY, ...(env.nameKeys?.() ?? [])])].map(engineRowOf)
