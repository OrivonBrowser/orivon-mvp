// How loudly the Bitcoin Crypto asks for a request, on the scale grants use (`riskLevelOf`): read from the payload's bytes with the reader that writes its facts, and from the keys that say which
// outputs are the person's. A payment out, a data output or an expensive fee is High; an input whose amount is not proven, or a transaction that contradicts itself, is Severe; coins that stay the
// person's, or a message, are Medium. A payload whose type and bytes disagree is one the signer refuses, so it is rated as nothing. Pure.
import { hex } from '@scure/base'
import type { AnsweredKey } from '../../../wallet/crypto.js'
import type { BtcNetwork } from '../../coin-lib/btc/btc-address.js'
import { btcPayloadRiskWith } from '../../coin-lib/btc/btc-decoder.js'
import type { BtcRisk } from '../../coin-lib/btc/btc-decoder.js'
import { hasPsbtMagic } from '../../coin-lib/btc/psbt-inspect.js'
import { BTC_BIP137, BTC_BIP322, BTC_PSBT, BTC_SWAP_REFUND } from '../../coin-lib/btc/payload-types.js'
import { collectibleSpends } from './collectibles.js'
import { ownedScripts } from './own.js'

const RISK: Readonly<Record<BtcRisk, number>> = { low: 3, medium: 5, high: 8, severe: 10 }

/** The risk of `payload` asked as `payloadType`, or null for a type that is none of the Bitcoin Crypto's or bytes that are not of that type. */
export function btcRisk (payloadType: string, payload: Uint8Array, network: BtcNetwork | undefined, keys: readonly AnsweredKey[]): number | null {
  const isMessage = payloadType === BTC_BIP322 || payloadType === BTC_BIP137
  if (!isMessage && payloadType !== BTC_PSBT && payloadType !== BTC_SWAP_REFUND) return null
  if (hasPsbtMagic(payload) === isMessage) return null
  const owned = ownedScripts(keys)
  const read = RISK[btcPayloadRiskWith(payload, { ...(network === undefined ? {} : { network }), owns: (script) => owned.has(hex.encode(script)) })]
  // A coin that may carry a collectible is never a small matter, wherever its satoshis go.
  return collectibleSpends(payload, network, keys).length > 0 ? Math.max(read, RISK.high) : read
}
