// What a provider says of the answer it is giving, as the router hears it.
import { isProvenBlock } from '../../integrations/host-protocol.js'

/** What one provider has said of the answer it is giving: heard only while the router still waits for that provider. */
export interface Mark {
  proven: boolean
  block: number | undefined
  open: boolean
}

/** Records a call of a provider's `prove`: a block that is no block number, or a call after the router stopped waiting, says nothing. */
export function hear (mark: Mark | undefined, block: unknown): void {
  if (mark === undefined || !mark.open) return
  if (block !== undefined && !isProvenBlock(block)) return
  mark.proven = true
  mark.block = block
}
