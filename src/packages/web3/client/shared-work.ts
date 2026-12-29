// What shared work sends while it is parked, and through whom. Work a mount shares between its readers has no call of its own: each request it sends
// goes through the chain of a reader that waits for it now, and while none does it sends nothing, so a read that comes in the grace period continues
// the work under its own call.

import type { Web3Chain } from './chain.js'
import type { EthStorage } from './ethstorage/files.js'
import type { Turns } from './memo.js'

/**
 * A chain whose every request goes through the chain of the newest reader that waits, and waits for one when none does. A request that fails after the
 * reader that carried it left may have failed only because that reader's call ended, so it is sent again through the next reader; a failure while the
 * reader still waited, or after the work was stopped, is the work's.
 */
export function sharedChain (work: AbortSignal, turns: Turns<Web3Chain>): Web3Chain {
  const through = async <R>(send: (chain: Web3Chain) => Promise<R>): Promise<R> => {
    for (;;) {
      const turn = await turns()
      try {
        return await send(turn.via)
      } catch (error) {
        if (!turn.left.aborted || work.aborted) throw error
      }
    }
  }
  return {
    block: async (options) => await through(async (chain) => await chain.block(options)),
    call: async (request) => await through(async (chain) => await chain.call(request)),
    getCode: async (request) => await through(async (chain) => await chain.getCode(request))
  }
}

/** An EthStorage that is asked for a piece only while some reader waits for the file: a piece already asked for is let finish, and none is asked for after. */
export function sharedEthStorage (ethstorage: EthStorage, turns: Turns<Web3Chain>): EthStorage {
  return {
    enabled: () => ethstorage.enabled(),
    piece: async (request, signal) => {
      await turns()
      return await ethstorage.piece(request, signal)
    }
  }
}
