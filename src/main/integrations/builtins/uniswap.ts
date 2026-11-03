// The Uniswap facilitator as a row of the registry's payment type, beside the direct transfer.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { uniswapRow } from '../../payments/uniswap-source.js'

export const uniswapSource = (): readonly NewBuiltIn[] => [uniswapRow()]
