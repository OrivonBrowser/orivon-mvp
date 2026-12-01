import { describe, expect, it } from 'vitest'
import { MAX_SERVER_WORDS, SEND_REFUSAL_REASONS, classifySendRefusal, isServerPolicy, sendRefusalOf, sendRefusalWords, serverWordsOf } from '../send-refusal.js'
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
  ['geth', 'future transaction tries to replace pending', 'rate-limited'],
  ['geth', 'tx fee (1.50 ether) exceeds the configured cap (1.00 ether)', 'fee-too-high'],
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
  ['publicnode', 'intrinsic gas too low', 'intrinsic-gas'],
  ['publicnode', 'gas limit too high - 20000000', 'gas-limit'],
  ['publicnode', 'invalid chain ID', 'chain-id'],
  ['publicnode', 'Insufficient funds for gas * price + value: have 0 want 105000000000000', 'insufficient-funds'],
  ['publicnode', 'couldn\'t get address from rawTx: error getting from', 'invalid-sender'],
  ['publicnode', 'max priority fee per gas higher than max fee per gas', 'other'],
  ['publicnode', 'reading transaction object failed - rawTx: 0x05c0', 'other'],
  ['MEV Blocker', 'err: insufficient funds for gas * price + value: address 0xB59E5cA98d5Ec86fcD6422F029564EE5C12b67a5 have 0 want 100000000000000 (supplied gas 20000)', 'insufficient-funds'],
  ['MEV Blocker', 'err: max fee per gas less than block base fee: address 0xB59E5cA98d5Ec86fcD6422F029564EE5C12b67a5, maxFeePerGas: 1, baseFee: 40975913 (supplied gas 21000)', 'fee-below-base'],
  ['MEV Blocker', 'block gas limit reached: remaining: 60000000, required: 100000000', 'gas-limit'],
  ['MEV Blocker', 'chainId does not match node\'s (have=5, want=1)', 'chain-id'],
  ['MEV Blocker', 'Request of eth_sendRawTransaction failed with: typed transaction has unknown type: 5', 'tx-type'],
  ['MEV Blocker', 'err: max priority fee per gas higher than max fee per gas: address 0xB59E5cA98d5Ec86fcD6422F029564EE5C12b67a5, maxPriorityFeePerGas: 5000000000, maxFeePerGas: 2000000000 (supplied gas 21000)', 'other'],
  ['a provider', 'Too Many Requests', 'rate-limited'],
  ['a provider', 'Your app has exceeded its compute units per second capacity', 'rate-limited'],
  ['a server', 'something this list does not know', 'other']
]

describe('classifySendRefusal', () => {
  it.each(MESSAGES)('reads %s\'s "%s" as %s', (_client, message, reason) => {
    expect(classifySendRefusal(-32000, message)).toBe(reason)
  })

  it('reads the code when the words say nothing: the codes of EIP-1474 and of the refusals geth gave a number', () => {
    const named: ReadonlyArray<readonly [number, SendRefusalReason]> = [[-32005, 'rate-limited'], [-38010, 'nonce-used'], [-38011, 'nonce-gap'], [-38012, 'fee-below-base'], [-38013, 'intrinsic-gas'], [-38014, 'insufficient-funds'], [-38015, 'gas-limit'], [-38024, 'invalid-sender'], [-38026, 'rate-limited']]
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
  it('is true for a fee a pool will not take, for a pool that takes no more and for a refusal nothing names, and for no refusal that is the transaction\'s own', () => {
    expect(SEND_REFUSAL_REASONS.filter(isServerPolicy)).toEqual(['underpriced', 'rate-limited', 'other'])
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

describe('the words kept of a refusal nothing names', () => {
  it('are the server\'s own, with every hex run and every long number taken out, so no address and no amount is left', () => {
    expect(serverWordsOf('err: max priority fee per gas higher than max fee per gas: address 0xB59E5cA98d5Ec86fcD6422F029564EE5C12b67a5, maxPriorityFeePerGas: 5000000000, maxFeePerGas: 2000000000 (supplied gas 21000)'))
      .toBe('err: max priority fee per gas higher than max fee per gas: address , maxPriorityFeePerGas: , maxFeePerGas: (supplied ga\u2026')
    expect(serverWordsOf('reading transaction object failed - rawTx: 0x05c0')).toBe('reading transaction object failed - rawTx:')
    expect(serverWordsOf('balance 1234567 want 123456 at 0x')).toBe('balance want 123456 at')
    const key = 'ab'.repeat(32)
    expect(serverWordsOf(`unknown ${key} hash`)).toBe('unknown hash')
  })

  it('are one line of plain characters, cut at the most the report keeps', () => {
    expect(serverWordsOf('line one\nline two\t\u202e\u0000 tail')).toBe('line one line two tail')
    const long = serverWordsOf('word '.repeat(100))
    expect(long.length).toBe(MAX_SERVER_WORDS)
    expect(long.endsWith('\u2026')).toBe(true)
    expect(serverWordsOf('   ')).toBe('')
  })

  it('go after the reason and the code in the failure\'s words, which still read back as the reason', () => {
    const words = sendRefusalWords('other', -32602, 'err: something else: address 0xB59E5cA98d5Ec86fcD6422F029564EE5C12b67a5 (supplied gas 21000)')
    expect(words).toBe('the server refused the transaction: other (code -32602): err: something else: address (supplied gas 21000)')
    expect(sendRefusalOf(words)).toBe('other')
    expect(sendRefusalWords('other', undefined, 'no node says this')).toBe('the server refused the transaction: other: no node says this')
    expect(sendRefusalWords('other', -32000, '0xabc 12345678')).toBe('the server refused the transaction: other (code -32000)')
  })

  it('are never kept for a refusal the list names, whatever the server said', () => {
    expect(sendRefusalWords('underpriced', -32000, 'transaction underpriced: address 0xabc')).toBe('the server refused the transaction: underpriced (code -32000)')
  })
})
