// What only the wallet knows about a Bitcoin payment it is asked to sign: which output scripts are its own, so the
// decoder can tell change from a payment, and which network the chosen list is for. The keys are the receiving and the
// change key of the index the caller was given, read from the Account that will sign.
import { hex } from '@scure/base'
import type { BtcDecoderContext } from '../../wallet/btc/btc-decoder.js'
import { parseFormat } from '../../wallet/btc/btc-address-lists.js'
import { parseBtcPath } from '../../wallet/btc/btc-paths.js'
import { ownScripts, type ReadKey } from '../../wallet/btc/own-scripts.js'
import type { Session } from './wallet-session.js'

/**
 * `also` is one more script to count as the person's: the address a swap refund pays, which the Crypto has proved is the Account's own.
 * `refundIndexes` are receive indexes of the same account whose addresses count too, the ones a payment's request names.
 */
export async function btcContextOf (session: Session, also?: Uint8Array, refundIndexes: readonly number[] = []): Promise<BtcDecoderContext> {
  const network = parseFormat(session.address.format)?.network ?? 'mainnet'
  const parts = parseBtcPath(session.address.path)
  if (parts === null) return { network }
  const readKey: ReadKey = async (scheme, path) => {
    const key = await session.account.accountGetKey(session.address.accountId, { scheme, path }).catch(() => null)
    return key?.ok === true ? key.publicKey : null
  }
  const owned = new Set<string>([...(also === undefined ? [] : [hex.encode(also)]), ...(await ownScripts(parts, readKey, refundIndexes)).map((script) => hex.encode(script))])
  return { network, owns: (script) => owned.has(hex.encode(script)) }
}
