// What the specs of the Swarm node's wallet share: the node's address (the address of a key the suite holds, so a transaction it signs is the node's own),
// the batch id a stand-in node lists, the signed transactions a node would send, and the way to put one through the gate as the node's broadcast does.
import type { ElectronApplication } from 'playwright'
import { BATCH_ID, NODE_ADDRESS, OTHER_ADDRESS, OTHER_KEY, calls, eip1559Tx, legacyTx, toPostage, toToken } from '../../src/main/verifier/tests/node-transactions.test-helpers.js'

export { NODE_ADDRESS, OTHER_ADDRESS }

export const BATCH = BATCH_ID.slice(2)

/** What a transaction of the node's is, signed by the node's key unless a key is given. */
export const transactions = {
  approval: async (amount: bigint, nonce = 0) => await legacyTx({ to: toToken, data: calls.approve(toPostage, amount), nonce }),
  creation: async (amountPerChunk: bigint, depth: number, nonce = 1) => await legacyTx({ data: calls.createBatch(NODE_ADDRESS, amountPerChunk, depth, 16, true), nonce }),
  /** A call of the postage contract that no purchase makes, as an EIP-1559 transaction. */
  priceChange: async () => await eip1559Tx({ data: calls.setPrice(1n) }),
  /** xBZZ sent to an address of someone else. */
  transfer: async (to: string, amount: bigint) => await legacyTx({ to: toToken, data: calls.transfer(to, amount) }),
  /** A call to a contract that is neither the token nor the postage contract. */
  elsewhere: async () => await legacyTx({ to: OTHER_ADDRESS, data: calls.transfer(OTHER_ADDRESS, 1n) }),
  /** An approval a key that is not the node's signed. */
  foreign: async (amount: bigint) => await legacyTx({ to: toToken, data: calls.approve(toPostage, amount), key: OTHER_KEY })
}

export const toHex = (raw: Uint8Array): string => Buffer.from(raw).toString('hex')

/** Puts a transaction through the gate the way the node's broadcast goes, and returns how that ended: `denied` when the gate refused it. */
export async function broadcast (app: ElectronApplication, raw: Uint8Array): Promise<{ ok: boolean, failure?: string }> {
  return await app.evaluate(async (_electron, rawHex) => {
    const hook = (globalThis as unknown as { __orivonDevEthFixtures?: { nodeBroadcast?: (hex: string) => Promise<{ ok: boolean, failure?: string }> } }).__orivonDevEthFixtures?.nodeBroadcast
    if (hook === undefined) throw new Error('this build has no way to send as the node: it is not a test build with the storage fixture')
    return await hook(rawHex)
  }, toHex(raw))
}
