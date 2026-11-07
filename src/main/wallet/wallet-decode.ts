// The facts of a request, read by the decoder the code's own module names, over exactly the bytes the Account will hash.
// The Bitcoin and Ethereum decoders are bound to what only the wallet knows about the request in hand (which outputs are its
// own; which name a resolver call changes), so a decoder is made for each request and never shared: another request's change
// address or name cannot make this one look safe.
import type { StandardModule } from '../../standards/module-format.js'
import type { BuiltinDecoder } from '../../standards/decoders/types.js'
import { createBtcDecoder } from '../../wallet/btc/btc-decoder.js'
import type { BtcDecoderContext } from '../../wallet/btc/btc-decoder.js'
import { createEthDecoder } from '../../wallet/eth/eth-decoder.js'
import type { EthDecoderContext } from '../../wallet/eth/eth-decoder.js'
import { MAX_SIGN_IN_LINE } from '../../wallet/eth/eth-facts.js'
import { decodeNostr } from '../../wallet/nostr/nostr-decoder.js'
import { createBuiltinDecoders } from '../standards/builtin-decoders.js'
import type { DecodeOutcome } from '../standards/builtin-decoders.js'
import { createDecoderRunner } from '../standards/decoder-runner.js'
import type { DecoderHostClient } from '../standards/decoder-runner.js'

/** A built-in decoder never reaches the host; asked for one anyway, it answers that none is there. */
const NO_HOST: DecoderHostClient = { request: async () => ({ ok: false, reason: 'unavailable' }) }

/** The decoder of each code, and the longest line it may answer when that is more than a built-in decoder's usual. */
const DECODERS: Readonly<Record<string, { readonly make: (btc: BtcDecoderContext, eth: EthDecoderContext) => BuiltinDecoder, readonly maxFacts?: number }>> = {
  ETH_0_1: { make: (_btc, eth) => createEthDecoder(eth), maxFacts: MAX_SIGN_IN_LINE },
  BTC_0_1: { make: (btc) => createBtcDecoder(btc) },
  NOSTR_0_1: { make: () => decodeNostr }
}

export type DecodeRequest = (code: string, payload: Uint8Array, btc?: BtcDecoderContext, eth?: EthDecoderContext) => Promise<DecodeOutcome>

/** `moduleOf` is the standards registry's lookup. A code whose module names no built-in decoder, or one this wallet has no reader for, gives no facts. */
export function createWalletDecoder (moduleOf: (code: string) => Pick<StandardModule, 'decoder'> | null): DecodeRequest {
  return async (code, payload, btc = {}, eth = {}) => {
    const decoder = moduleOf(code)?.decoder
    const own = Object.hasOwn(DECODERS, code) ? DECODERS[code] : undefined
    if (decoder?.kind !== 'builtin' || own === undefined) return { ok: false, reason: 'unavailable' }
    const builtin = createBuiltinDecoders()
    builtin.register(decoder.id, own.make(btc, eth), own.maxFacts)
    return await createDecoderRunner({ host: NO_HOST, builtin }).decode(decoder, payload)
  }
}
