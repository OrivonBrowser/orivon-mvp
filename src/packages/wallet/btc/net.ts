// How the Bitcoin Crypto reads the chain: `BTC_NET_0_1_READONLY` as the call being answered was handed it (`context.use`), so each read is filed under the call that needed it, runs on the
// Crypto's own grant and inside that call's deadline. Nothing here names a node: the person's own nodes answer, in the person's order. The Crypto reads one thing, the bytes of a funding
// transaction, to put the proof of an input into the request.
import type { CodeHandle, OrivonUse } from '../../../contracts/index.js'
import { BTC_READ_CODE } from '../integration/declaration.js'

/** A reader of funding transactions for the calls the host answers: `read(use)` is the `getTransaction` of one call, whose first read opens the node's handle. */
export function createTransactionReader (): (use: OrivonUse) => (txid: string) => Promise<Uint8Array | null> {
  return (use) => {
    let opened: Promise<CodeHandle> | undefined
    const handle = async (): Promise<CodeHandle> => {
      opened ??= (async () => {
        const found = await use(BTC_READ_CODE)
        if (found === null) throw new Error('no Bitcoin node is set to answer')
        return found
      })()
      return await opened
    }
    return async (txid) => {
      const read = (await handle())['getTransaction']
      if (typeof read !== 'function') throw new Error('the Bitcoin node does not answer getTransaction')
      const answer = await (read as (...given: unknown[]) => Promise<unknown>)(txid)
      const raw = typeof answer === 'object' && answer !== null ? (answer as { raw?: unknown }).raw : undefined
      return raw instanceof Uint8Array ? raw : null
    }
  }
}
