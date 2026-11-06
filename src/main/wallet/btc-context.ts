// What only the wallet knows about a Bitcoin payment it is asked to sign: which output scripts are its own, so the
// decoder can tell change from a payment, and which network the chosen list is for. The keys are the receiving and the
// change key of the index the caller was given, read from the Account that will sign.
import { hex } from '@scure/base'
import type { BtcDecoderContext } from '../../wallet/btc/btc-decoder.js'
import { parseFormat } from '../../wallet/btc/btc-address-lists.js'
import { scriptOfKey } from '../../wallet/btc/btc-address.js'
import { btcPath, KIND_OF_PURPOSE, parseBtcPath, schemeOfPurpose } from '../../wallet/btc/btc-paths.js'
import type { Session } from './wallet-session.js'

/**
 * `also` is one more script to count as the person's: the address a swap refund pays, which the Crypto has proved is the Account's own.
 * `refundIndexes` are receive indexes of the same account whose addresses count too, the ones a payment's request names.
 */
export async function btcContextOf (session: Session, also?: Uint8Array, refundIndexes: readonly number[] = []): Promise<BtcDecoderContext> {
  const network = parseFormat(session.address.format)?.network ?? 'mainnet'
  const parts = parseBtcPath(session.address.path)
  if (parts === null) return { network }
  const kind = KIND_OF_PURPOSE[parts.purpose]
  const scheme = schemeOfPurpose(parts.purpose)
  const owned = new Set<string>(also === undefined ? [] : [hex.encode(also)])
  const paths = [...([0, 1] as const).map((chain) => btcPath({ ...parts, chain })), ...refundIndexes.map((index) => btcPath({ ...parts, chain: 0, index }))]
  for (const path of paths) {
    const key = await session.account.accountGetKey(session.address.accountId, { scheme, path }).catch(() => null)
    const script = key?.ok === true ? scriptOfKey(key.publicKey, kind) : null
    if (script !== null) owned.add(hex.encode(script))
  }
  return { network, owns: (script) => owned.has(hex.encode(script)) }
}
