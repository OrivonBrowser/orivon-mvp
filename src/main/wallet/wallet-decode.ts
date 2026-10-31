// The facts of a request, read by the decoder the code's own module names, over exactly the bytes the Account will hash.
// The Bitcoin decoder is bound to what only the wallet knows about the payment in hand (which outputs are its own), so a
// decoder is made for each request and never shared: another request's change address cannot make this one look safe.
import type { StandardModule } from '../../standards/module-format.js'
import type { BuiltinDecoder } from '../../standards/decoders/types.js'
import { createBtcDecoder } from '../../wallet/btc/btc-decoder.js'
import type { BtcDecoderContext } from '../../wallet/btc/btc-decoder.js'
import { decodeEth } from '../../wallet/eth/eth-decoder.js'
import { decodeNostr } from '../../wallet/nostr/nostr-decoder.js'
import { createBuiltinDecoders } from '../standards/builtin-decoders.js'
import type { DecodeOutcome } from '../standards/builtin-decoders.js'
import { createDecoderRunner } from '../standards/decoder-runner.js'
import type { DecoderHostClient } from '../standards/decoder-runner.js'

/** A built-in decoder never reaches the host; asked for one anyway, it answers that none is there. */
const NO_HOST: DecoderHostClient = { request: async () => ({ ok: false, reason: 'unavailable' }) }

const DECODERS: Readonly<Record<string, (btc: BtcDecoderContext) => BuiltinDecoder>> = {
  ETH_0_1: () => decodeEth,
  BTC_0_1: (btc) => createBtcDecoder(btc),
  NOSTR_0_1: () => decodeNostr
}

export type DecodeRequest = (code: string, payload: Uint8Array, btc?: BtcDecoderContext) => Promise<DecodeOutcome>

/** `moduleOf` is the standards registry's lookup. A code whose module names no built-in decoder, or one this wallet has no reader for, gives no facts. */
export function createWalletDecoder (moduleOf: (code: string) => Pick<StandardModule, 'decoder'> | null): DecodeRequest {
  return async (code, payload, btc = {}) => {
    const decoder = moduleOf(code)?.decoder
    const make = Object.hasOwn(DECODERS, code) ? DECODERS[code] : undefined
    if (decoder?.kind !== 'builtin' || make === undefined) return { ok: false, reason: 'unavailable' }
    const builtin = createBuiltinDecoders()
    builtin.register(decoder.id, make(btc))
    return await createDecoderRunner({ host: NO_HOST, builtin }).decode(decoder, payload)
  }
}
