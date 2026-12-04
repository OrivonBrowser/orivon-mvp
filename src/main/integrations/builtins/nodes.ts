// The rows of the network nodes the browser ships as integrations (src/packages/nodes/): the package describes them, and this is where they join the list of every built-in row.
import { nodesRows } from '../../../packages/nodes/main/index.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'

export const nodesSource = (): readonly NewBuiltIn[] => nodesRows()
