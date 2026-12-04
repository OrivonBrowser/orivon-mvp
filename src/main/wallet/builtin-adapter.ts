// The Cryptos the browser's own code implements, as the wallet reads any Crypto: they keep no reading of a request, so this wraps the decoders of
// `wallet-decode.ts` into the `read` every Crypto has, and names the row each stands for. Temporary: a Crypto that moves out of core into its package reads its
// own requests, and its adapter goes. The reading is the browser's own code, so the sheet draws it as the browser's words (`CryptoIdentity.browser`).
import type { CoreCrypto, CryptoIdentity, CryptoProvider, ReadResult } from '../../wallet/crypto.js'
import { factsFromLine } from './confirm-facts.js'
import type { FactsStyle } from './confirm-facts.js'
import type { DecodeRequest } from './wallet-decode.js'

export interface CoreCryptoReading {
  readonly decode: DecodeRequest
  /** The row the Crypto stands for. */
  readonly by: Pick<CryptoIdentity, 'id' | 'name'>
  /** How the code's decoder writes its line (`FactsStyle`). */
  readonly style: FactsStyle
}

/** `crypto` with a `read` of the decoder of its code and the identity of its row; every other member is its own. */
export function adaptCoreCrypto<T extends CoreCrypto> (crypto: T, reading: CoreCryptoReading): T & CryptoProvider {
  const read = async (request: Parameters<CryptoProvider['read']>[0], hints?: Parameters<CryptoProvider['read']>[1]): Promise<ReadResult> => {
    const outcome = await reading.decode(crypto.code, request.payload, hints?.btc, hints?.eth)
    if (!outcome.ok) return { ok: false, reason: 'unavailable' }
    const { headline, rows, chips } = factsFromLine(outcome.facts, reading.style)
    return { ok: true, facts: { headline, rows: rows.map(({ label, value }) => ({ label, value })), chips } }
  }
  return { ...crypto, by: { id: reading.by.id, name: reading.by.name, browser: true }, read }
}
