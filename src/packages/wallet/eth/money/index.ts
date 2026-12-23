// The functions of `CRYPTO_RULES_0_2` that read, build and follow a payment of ETH_0_1: who the recipient is, what the addresses hold, what moves cost, the place
// of a transaction in line, the transaction of a move, its send and what became of it. The browser asks the person before any signature; nothing here signs.
import type { IntegrationCallContext, IntegrationImplementation } from '../../../../contracts/index.js'
import { ETH_CODE } from '../../../../wallet/eth/eth-code.js'
import { Refusal } from '../crypto.js'
import type { ChainNodes, ChainPicker } from '../chains.js'
import { ethAsset } from './assets.js'
import { buildMove } from './build.js'
import { costOf } from './cost.js'
import { lookUp, sendRaw } from './follow.js'
import { holdingsOf } from './holdings.js'
import { placeOfOperation } from './place.js'
import { readRecipient } from './recipient.js'

const OTHER_COIN = { ok: false, words: 'this coin does not read that' } as const

function mustBeEther (coin: unknown): void {
  if (coin !== ETH_CODE) throw new Refusal('bad-arguments')
}

export function createEthMoney (nodes: ChainPicker): IntegrationImplementation {
  const on = (context: IntegrationCallContext) => async (chainId?: number): Promise<ChainNodes> => await nodes(context.use, chainId)
  return {
    recipient: (_context: IntegrationCallContext, coin: unknown, asset: unknown, text: unknown) => {
      const found = coin === ETH_CODE ? ethAsset(asset) : undefined
      return found === undefined || typeof text !== 'string' ? { ok: false } : readRecipient(found, text)
    },

    holdings: async (context: IntegrationCallContext, coin: unknown, sources: unknown, assets: unknown) => coin === ETH_CODE ? await holdingsOf(nodes, context.use, sources, assets) : [],

    cost: async (context: IntegrationCallContext, coin: unknown, moves: unknown) => coin === ETH_CODE ? await costOf(on(context), moves) : OTHER_COIN,

    place: async (context: IntegrationCallContext, coin: unknown, operation: unknown, from: unknown) => {
      mustBeEther(coin)
      return await placeOfOperation(on(context), operation, from)
    },

    // `spent` and `keys` are a coin's that spends outputs: an account's next transaction is told apart by its place alone.
    build: async (context: IntegrationCallContext, coin: unknown, move: unknown, from: unknown, place: unknown) => coin === ETH_CODE ? await buildMove(on(context), move, from, place) : OTHER_COIN,

    send: async (context: IntegrationCallContext, coin: unknown, raw: unknown) => coin === ETH_CODE ? await sendRaw(context.use, nodes, raw) : 'refused',

    look: async (context: IntegrationCallContext, coin: unknown, id: unknown, raw: unknown, move: unknown, shownOnly: unknown = null) => {
      mustBeEther(coin)
      return await lookUp(context.use, nodes, id, raw, move, shownOnly === true)
    }
  }
}
