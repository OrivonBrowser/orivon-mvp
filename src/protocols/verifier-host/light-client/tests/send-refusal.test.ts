import { describe, expect, it } from 'vitest'
import { SEND_REFUSAL_REASONS, classifySendRefusal, isServerPolicy, sendRefusalOf, sendRefusalWords } from '../send-refusal.js'
import type { SendRefusalReason } from '../send-refusal.js'

/** What each client says when it refuses a signed transaction, from its own sources, with the reason a person is told. */
const MESSAGES: ReadonlyArray<readonly [client: string, message: string, reason: SendRefusalReason]> = [
  ['geth', 'transaction underpriced', 'underpriced'],
  ['geth', 'replacement transaction underpriced', 'underpriced'],
  ['geth', 'transaction gas price below minimum: gas tip cap 1100, minimum needed 1000000000', 'underpriced'],
  ['geth', 'max fee per gas less than block base fee: address 0x0C8B0442753E888B6261Bc94a02CEFEd4c56b90c, maxFeePerGas: 100000000 baseFee: 170000000', 'fee-below-base'],
  ['geth', 'insufficient funds for gas * price + value: balance 0, tx cost 21000000000000, overshot 21000000000000', 'insufficient-funds'],
  ['geth', 'insufficient funds for transfer', 'insufficient-funds'],
  ['geth', 'intrinsic gas too low: have 20999, want 21000', 'intrinsic-gas'],
  ['geth', 'insufficient gas for floor data gas cost: have 21000, want 21640', 'intrinsic-gas'],
  ['geth', 'exceeds block gas limit', 'gas-limit'],
  ['geth', 'transaction gas limit too high (cap: 16777216, tx: 30000000)', 'gas-limit'],
  ['geth', 'invalid sender', 'invalid-sender'],
  ['geth', 'invalid transaction v, r, s values', 'invalid-sender'],
  ['geth', 'sender not an eoa: address 0x0C8B0442753E888B6261Bc94a02CEFEd4c56b90c, codehash: 0xabc', 'invalid-sender'],
  ['geth', 'invalid chain id for signer: have 5 want 1', 'chain-id'],
  ['geth', 'only replay-protected (EIP-155) transactions allowed over RPC', 'chain-id'],
  ['geth', 'nonce too high: address 0x0C8B0442753E888B6261Bc94a02CEFEd4c56b90c, tx: 12 state: 9', 'nonce-gap'],
  ['geth', 'nonce too low: next nonce 9, tx nonce 7', 'nonce-used'],
  ['geth', 'transaction type not supported', 'tx-type'],
  ['geth', 'txpool is full', 'rate-limited'],
  ['geth', 'account limit exceeded', 'rate-limited'],
  ['erigon', 'underpriced', 'underpriced'],
  ['erigon', 'fee too low', 'underpriced'],
  ['erigon', 'replacement transaction underpriced', 'underpriced'],
  ['erigon', 'IntrinsicGas', 'intrinsic-gas'],
  ['erigon', 'insufficient funds for gas * price + value', 'insufficient-funds'],
  ['erigon', 'invalid sender', 'invalid-sender'],
  ['erigon', 'nonce too low', 'nonce-used'],
  ['erigon', 'fork supporting this transaction type is not activated yet', 'tx-type'],
  ['erigon', 'pending sub-pool is full', 'rate-limited'],
  ['nethermind', 'FeeTooLow, FeePerGas needs to be higher than 1000000000 to be added to the TxPool. Affordable gas price of the transaction is 1100.', 'underpriced'],
  ['nethermind', 'FeeTooLowToCompete', 'underpriced'],
  ['nethermind', 'FeeTooLow, MaxFeePerGas too low. MaxFeePerGas: 100000000, BaseFee: 170000000, MaxPriorityFeePerGas:1100, Block number: 26537183', 'fee-below-base'],
  ['nethermind', 'InsufficientFunds, Balance is 0 less than sending value + gas 21000', 'insufficient-funds'],
  ['nethermind', 'OldNonce, Nonce of the transaction is too low', 'nonce-used'],
  ['nethermind', 'NonceGap, Nonce is too high', 'nonce-gap'],
  ['nethermind', 'SenderIsContract', 'invalid-sender'],
  ['nethermind', 'GasLimitExceeded, Gas limit is above the block gas limit', 'gas-limit'],
  ['nethermind', 'Invalid, Transaction ChainId 5 does not match the chain 1', 'chain-id'],
  ['reth', 'transaction underpriced', 'underpriced'],
  ['reth', 'insufficient gas price to replace existing transaction', 'underpriced'],
  ['reth', 'transaction overdraws from account, balance: 0, cost: 21000000000000', 'insufficient-funds'],
  ['reth', 'intrinsic gas too low', 'intrinsic-gas'],
  ['reth', "transaction's gas limit 40000000 exceeds block's gas limit 36000000", 'gas-limit'],
  ['reth', 'discarded on insert due to pool limits', 'rate-limited'],
  ['besu', 'Gas price below configured minimum gas price', 'underpriced'],
  ['besu', 'Gas price below current base fee', 'fee-below-base'],
  ['besu', 'Max fee per gas below current base fee', 'fee-below-base'],
  ['besu', 'Replacement transaction underpriced', 'underpriced'],
  ['besu', 'Upfront cost exceeds account balance', 'insufficient-funds'],
  ['besu', 'Intrinsic gas exceeds gas limit', 'intrinsic-gas'],
  ['besu', 'Wrong chainId', 'chain-id'],
  ['besu', 'Nonce too low', 'nonce-used'],
  ['besu', 'Transaction pool is full', 'rate-limited'],
  ['a provider', 'Too Many Requests', 'rate-limited'],
  ['a provider', 'Your app has exceeded its compute units per second capacity', 'rate-limited'],
  ['a server', 'something this list does not know', 'other']
]

describe('classifySendRefusal', () => {
  it.each(MESSAGES)('reads %s\'s "%s" as %s', (_client, message, reason) => {
    expect(classifySendRefusal(-32000, message)).toBe(reason)
  })

  it('reads the code when the words say nothing: the codes of EIP-1474 and of the refusals geth gave a number', () => {
    const named: ReadonlyArray<readonly [number, SendRefusalReason]> = [[-32005, 'rate-limited'], [-38010, 'nonce-used'], [-38011, 'nonce-gap'], [-38013, 'intrinsic-gas'], [-38014, 'insufficient-funds'], [-38015, 'gas-limit'], [-38024, 'invalid-sender'], [-38026, 'rate-limited']]
    for (const [code, reason] of named) expect(classifySendRefusal(code, '')).toBe(reason)
    expect(classifySendRefusal(-32000, '')).toBe('other')
    expect(classifySendRefusal(undefined, '')).toBe('other')
  })

  it('lets the words decide over the code', () => {
    expect(classifySendRefusal(-38014, 'transaction underpriced')).toBe('underpriced')
  })

  it('names every reason of the list at least once', () => {
    const seen = new Set(MESSAGES.map(([, , reason]) => reason))
    for (const reason of SEND_REFUSAL_REASONS) expect(seen.has(reason)).toBe(true)
  })
})

describe('isServerPolicy', () => {
  it('is true for a fee a pool will not take and for a pool that takes no more, and for no refusal that is the transaction\'s own', () => {
    expect(SEND_REFUSAL_REASONS.filter(isServerPolicy)).toEqual(['underpriced', 'rate-limited'])
  })
})

describe('sendRefusalWords and sendRefusalOf', () => {
  it('put the reason and the code in words, and read the reason back', () => {
    const words = sendRefusalWords('underpriced', -32000)
    expect(words).toBe('the server refused the transaction: underpriced (code -32000)')
    expect(sendRefusalOf(words)).toBe('underpriced')
    expect(sendRefusalOf(sendRefusalWords('rate-limited', undefined))).toBe('rate-limited')
  })

  it('read no reason from words that name none, or one that is not on the list', () => {
    expect(sendRefusalOf('the server answered 503; the transaction may have reached the network')).toBeUndefined()
    expect(sendRefusalOf('the server refused the transaction: because-it-said-so')).toBeUndefined()
    expect(sendRefusalOf('')).toBeUndefined()
  })
})
