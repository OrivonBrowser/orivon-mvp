// The gas limit of a transaction whose page named none. A node's estimate is the gas a run of the call used or the least limit it succeeds at, and a node of the person's own may give the first: a call that
// hands gas on to another needs more than it uses, since each call passes on at most 63/64 of what is left, so a limit set to such an estimate runs out inside the call and the fee is paid for a
// transaction that did nothing; and either figure is for one block's state, which may move before the transaction is mined. The limit is the estimate and a half more, the rule of the transaction controller of MetaMask (`addGasBuffer`, with `DEFAULT_GAS_MULTIPLIER` 1.5 and
// `MAX_GAS_BLOCK_PERCENT` 90, in its `utils/gas.ts`): the padded value while it stays under nine tenths of the block's gas limit, else that share, and an estimate already above the share unchanged.
// A person pays for the gas a transaction uses, never for the unused part of its limit.

const MARGIN_PERCENT = 150
const BLOCK_SHARE_PERCENT = 90
const QUANTITY = /^0x[0-9a-fA-F]{1,64}$/

/** What one transaction may ask for: from Osaka (EIP-7825) no node takes a transaction with more gas than 2^24, so a margin never reaches past it. */
export const TX_GAS_CAP = 16_777_216

/** The gas limit of a block as the network gave it (a number, or a quantity), or undefined when the answer holds none. */
export function gasLimitOfBlock (block: unknown): number | undefined {
  if (typeof block !== 'object' || block === null || Array.isArray(block)) return undefined
  const given = (block as { gasLimit?: unknown }).gasLimit
  const value = typeof given === 'number' && Number.isSafeInteger(given) ? BigInt(given) : typeof given === 'string' && QUANTITY.test(given) ? BigInt(given) : 0n
  return value > 0n && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : undefined
}

/** The limit to sign for an estimate, given the gas limit of the latest block when it is known. Never below the estimate. */
export function gasWithMargin (estimate: number, blockGasLimit: number | undefined): number {
  const ceiling = blockGasLimit === undefined ? TX_GAS_CAP : Math.min(Math.floor(blockGasLimit * BLOCK_SHARE_PERCENT / 100), TX_GAS_CAP)
  if (estimate > ceiling) return estimate
  const padded = Math.floor(estimate * MARGIN_PERCENT / 100)
  return padded < ceiling ? padded : ceiling
}
