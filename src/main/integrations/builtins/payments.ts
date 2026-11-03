// The payment facilitators this build ships, as rows of the registry's payment type: the built-in direct transfer, Boltz and THORChain, on from the first start.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { boltzRow } from '../../payments/boltz-source.js'
import { directTransferRow } from '../../payments/direct-transfer-source.js'
import { thorchainRow } from '../../payments/thorchain-source.js'

export const paymentsSource = (): readonly NewBuiltIn[] => [directTransferRow(), boltzRow(), thorchainRow()]
