// The executor of the direct transfer: sends a leg to the Ethereum or the Bitcoin half by its asset, and refuses anything that is not a
// leg the direct transfer facilitator quoted, or that did not come as a confirmed leg.

import { readDirectAsset } from '../../../payments/assets.js'
import { DIRECT_TRANSFER_ID } from '../../../payments/facilitators/direct-transfer.js'
import { sameAsset } from '../../../payments/types.js'
import { advanceBitcoin, startBitcoin } from './bitcoin-transfer.js'
import type { BitcoinDeps } from './bitcoin-transfer.js'
import { adoptEthereum, advanceEthereum, EXECUTOR_ID, startEthereum } from './ethereum-transfer.js'
import type { EthereumDeps } from './ethereum-transfer.js'
import type { LegExecutor } from './executor.js'
import { isConfirmedLeg, refuse } from './executor.js'
import { createNonceLedger } from './nonce-ledger.js'
import type { BtcPort, EthPort, SignPort } from './ports.js'

export interface DirectExecutorDeps {
  readonly now: () => number
  readonly testNetworks: () => boolean
  readonly eth: EthPort
  readonly btc: BtcPort
  readonly sign: SignPort
}

export function createDirectTransferExecutor (deps: DirectExecutorDeps): LegExecutor {
  const ethereum: EthereumDeps = { now: deps.now, testNetworks: deps.testNetworks, eth: deps.eth, sign: deps.sign, nonces: createNonceLedger() }
  const bitcoin: BitcoinDeps = { now: deps.now, btc: deps.btc, sign: deps.sign }
  return {
    id: EXECUTOR_ID,
    async start (input, signal) {
      if (!isConfirmedLeg(input)) return refuse('a payment starts only from a route the person confirmed')
      const { leg } = input
      if (leg.facilitator !== DIRECT_TRANSFER_ID || leg.mechanism !== 'transfer' || !sameAsset(leg.from, leg.to)) return refuse('not a leg of the direct transfer')
      const asset = readDirectAsset(leg.from)
      if (asset === undefined) return refuse('not an asset the direct transfer moves')
      return asset.kind === 'bitcoin' ? await startBitcoin(bitcoin, input, signal) : await startEthereum(ethereum, input, asset, signal)
    },
    async advance (state, signal) {
      if (state.executor !== EXECUTOR_ID) return refuse('not a leg of the direct transfer')
      return state.network === 'bitcoin' ? await advanceBitcoin(bitcoin, state, signal) : await advanceEthereum(ethereum, state, signal)
    },
    adopt: (state) => { adoptEthereum(ethereum, state) }
  }
}
