// The payment facilitators this build ships, as rows of the registry's payment type: the built-in direct transfer, on from the first start.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { directTransferRow } from '../../payments/direct-transfer-source.js'

export const paymentsSource = (): readonly NewBuiltIn[] => [directTransferRow()]
