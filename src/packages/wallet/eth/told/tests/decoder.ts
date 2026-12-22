// The line a name call reads as through the Crypto's own composition of the plain reading and the declaration's: what `createEthDecoder` writes for one, from the copy this folder's parent reads with.
import { factsLine } from '../../../../../wallet/eth/eth-facts.js'
import type { EthDecoderContext } from '../../../../../wallet/eth/eth-decoder.js'
import { nameReading } from '../name-call.js'

export const createEthDecoder = (context: EthDecoderContext) => (payload: Uint8Array): string | null => {
  const reading = nameReading(payload, context.nameCall)
  return reading === null ? null : factsLine(reading, reading.maxLine)
}
