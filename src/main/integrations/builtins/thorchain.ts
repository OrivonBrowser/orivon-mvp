// The row of the THORChain node the browser ships as an integration (src/packages/thorchain/): the package describes it, and this is where it joins the list of every built-in row.
import { thorchainRows } from '../../../packages/thorchain/main/index.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'

export const thorchainSource = (): readonly NewBuiltIn[] => thorchainRows()
