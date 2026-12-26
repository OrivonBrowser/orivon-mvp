// A Taproot receive address is the one the wallet gives a site as where collectibles are kept (`./page/bitcoin.ts`, purpose `ordinals`), and nothing here reads which coin carries one. So a
// spend of any coin at such an address is cautioned of: whatever is kept on the coin moves with it. Which inputs those are is read from the request's keys. Pure.
import { hex } from '@scure/base'
import type { AnsweredKey } from '../../../wallet/crypto.js'
import { encodeAddress } from '../../coin-lib/btc/btc-address.js'
import type { BtcNetwork } from '../../coin-lib/btc/btc-address.js'
import { parseBtcPath } from '../../coin-lib/btc/btc-paths.js'
import { readPsbt, viewInputsForFee } from '../../coin-lib/btc/psbt-inspect.js'
import { ownedScripts } from './own.js'

export interface CollectibleSpend { readonly outpoint: string, readonly address: string }

/** The inputs of `payload` that spend a coin at a Taproot receive address among `keys`; none for a payload that is no PSBT. */
export function collectibleSpends (payload: Uint8Array, network: BtcNetwork | undefined, keys: readonly AnsweredKey[]): readonly CollectibleSpend[] {
  const tx = readPsbt(payload)
  if (tx === null) return []
  const kept = ownedScripts(keys.filter(({ path }) => {
    const parts = parseBtcPath(path)
    return parts?.purpose === 86 && parts.chain === 0
  }))
  return viewInputsForFee(tx).flatMap(({ outpoint, script }) => {
    if (script === null || !kept.has(hex.encode(script))) return []
    const address = encodeAddress(script, network ?? 'mainnet')
    return address === null ? [] : [{ outpoint, address }]
  })
}
