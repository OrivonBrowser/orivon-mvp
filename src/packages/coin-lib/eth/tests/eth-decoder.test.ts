import { hexToBytes } from '@noble/hashes/utils.js'
import { serializeTransaction } from 'viem'
import type { TransactionSerializable } from 'viem'
import { describe, expect, it } from 'vitest'
import { createBuiltinDecoders } from '../../../../main/standards/builtin-decoders.js'

import { ethPayload } from '../../sign-payloads/eth.js'
import { decodeEth, readEthPayload } from '../eth-decoder.js'
import { factsLine, MAX_FACTS_LINE, MAX_SIGN_IN_LINE } from '../eth-facts.js'
import { PERMIT2 } from '../eth-known.js'
import { screenEth } from '../../../wallet/eth/risk.js'
import { vectors } from './vector-rows.js'

/** The reader under the bounds the browser holds a decoder's line to. */
const bounded = createBuiltinDecoders()
bounded.register('eth', decodeEth, MAX_SIGN_IN_LINE)

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const SPENDER = '0x1111111111111111111111111111111111111111'
const OWNER = '0x2222222222222222222222222222222222222222'
const UINT256_MAX = (1n << 256n) - 1n
const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const word = (value: bigint): string => value.toString(16).padStart(64, '0')
const addressWord = (address: string): string => address.slice(2).toLowerCase().padStart(64, '0')

const base = { type: 'eip1559', chainId: 1, nonce: 9, gas: 100_000n, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n } as const

interface Fields { to?: `0x${string}` | null, data?: `0x${string}`, value?: bigint, chainId?: number, gas?: bigint, maxFeePerGas?: bigint, maxPriorityFeePerGas?: bigint }

function transaction (fields: Fields): Uint8Array {
  const merged = { ...base, ...fields } as TransactionSerializable
  return ethPayload('eth-transaction', hexToBytes(serializeTransaction(merged).slice(2)))
}

const call = (to: `0x${string}`, selector: string, ...words: string[]): Uint8Array => transaction({ to, data: `0x${selector}${words.join('')}` })
const message = (value: string | Uint8Array): Uint8Array => ethPayload('eth-personal-message', typeof value === 'string' ? text(value) : value)
const typed = (request: unknown): Uint8Array => ethPayload('eth-typed-data', text(JSON.stringify(request)))

/** The one line a person reads, and the checks every line must pass. */
function line (payload: Uint8Array, max = MAX_FACTS_LINE): string {
  const facts = decodeEth(payload)
  expect(facts, 'the payload is read').not.toBeNull()
  expectSafe(facts as string, max)
  return facts as string
}

function expectSafe (facts: string, max = MAX_FACTS_LINE): void {
  expect(facts.length).toBeLessThanOrEqual(max)
  expect(facts).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u)
}

const permitRequest = (domainName: string, verifyingContract: string, value: string, extra: Record<string, unknown> = {}): unknown => ({
  types: {
    EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
    Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }]
  },
  primaryType: 'Permit',
  domain: { name: domainName, version: '2', chainId: 1, verifyingContract },
  message: { owner: OWNER, spender: SPENDER, value, nonce: 0, deadline: 1_893_456_000, ...extra }
})

describe('the facts of a transaction', () => {
  it('names a plain transfer with the network, the recipient, the amount, the fee and the nonce', () => {
    const facts = line(transaction({ to: '0x3535353535353535353535353535353535353535', value: 10n ** 18n }))
    expect(facts).toContain('Send 1 ETH to 0x3535...3535')
    expect(facts).toContain('Network: Ethereum (1)')
    expect(facts).toContain('To: 0x3535353535353535353535353535353535353535')
    expect(facts).toContain('Fee: up to 0.003 ETH')
    expect(facts).toContain('Nonce: 9')
  })

  it('names the coin of another network and says when it does not know one', () => {
    expect(line(transaction({ chainId: 137, to: SPENDER, value: 5n * 10n ** 17n }))).toContain('Send 0.5 POL')
    expect(line(transaction({ chainId: 999_999, to: SPENDER, value: 1n }))).toContain("of the network's own coin")
  })

  it('writes the fee as a ceiling in three significant digits, never below what it is a ceiling of and never nothing', () => {
    // 100 000 gas at 689 596 492 wei is 0.0000689596492 of a coin: the 18 places the sum carries are not a figure to read.
    expect(line(transaction({ to: SPENDER, gas: 100_000n, maxFeePerGas: 689_596_492n, maxPriorityFeePerGas: 1n }))).toContain('Fee: up to 0.000069 ETH')
    expect(line(transaction({ to: SPENDER, gas: 1n, maxFeePerGas: 1_001n, maxPriorityFeePerGas: 1n }))).toContain('Fee: up to 0.00000000000000101 ETH')
    expect(line(transaction({ to: SPENDER, gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }))).toContain('Fee: up to 0.000000000000000001 ETH')
    expect(line(transaction({ to: SPENDER, gas: 21_000n, maxFeePerGas: 30_000_000_000n }))).toContain('Fee: up to 0.00063 ETH')
    expect(line(transaction({ to: SPENDER, gas: 1n, maxFeePerGas: 9_996n, maxPriorityFeePerGas: 1n }))).toContain('Fee: up to 0.00000000000001 ETH')
  })

  it('never cuts the whole part of a fee, and writes a large one up to the next whole coin', () => {
    expect(line(transaction({ to: SPENDER, gas: 1_000_000n, maxFeePerGas: 12_345_678_900_000_000n }))).toContain('Fee: up to 12346 ETH')
  })

  it('writes the fee of a contract call, and of a call a router reader names, the same way', () => {
    const facts = readEthPayload(call(USDC, 'a9059cbb', addressWord(SPENDER), word(5n)))
    expect(facts?.rows.find((row) => row.label === 'Fee')?.value).toBe('up to 0.003 ETH')
    const unknown = readEthPayload(transaction({ to: SPENDER, data: '0xf14fcbc8', gas: 100_000n, maxFeePerGas: 689_596_492n, maxPriorityFeePerGas: 1n }))
    expect(unknown?.rows.find((row) => row.label === 'Fee')?.value).toBe('up to 0.000069 ETH')
  })

  it('calls out a very high network fee', () => {
    expect(line(transaction({ to: SPENDER, gas: 1_000_000n, maxFeePerGas: 1_000_000_000_000n }))).toContain('Warning: The network fee is very high')
  })

  it('reads a legacy transaction with a chain id the same way', () => {
    const payload = ethPayload('eth-transaction', hexToBytes(serializeTransaction({ type: 'legacy', chainId: 1, nonce: 1, gasPrice: 20_000_000_000n, gas: 21_000n, to: SPENDER, value: 1n }).slice(2)))
    expect(line(payload)).toContain('Send 0.000000000000000001 ETH')
  })

  it('names a token transfer by its token, with the amount in the token\'s units', () => {
    const facts = line(call(USDC, 'a9059cbb', addressWord(SPENDER), word(1_500_000_000n)))
    expect(facts).toContain('Send 1500 USDC to 0x1111...1111')
    expect(facts).toContain(`Token: USDC (${USDC})`)
  })

  it('names transferFrom with who the tokens are taken from', () => {
    const facts = line(call(USDC, '23b872dd', addressWord(OWNER), addressWord(SPENDER), word(2_000_000n)))
    expect(facts).toContain('Send 2 USDC to 0x1111...1111')
    expect(facts).toContain(`Taken from: ${OWNER}`)
  })

  it('names safeTransferFrom as the move of one token of a collection, with no amount', () => {
    const facts = line(call('0x5555555555555555555555555555555555555555', '42842e0e', addressWord(OWNER), addressWord(SPENDER), word(12345n)))
    expect(facts).toContain('Send token #12345 of 0x5555...5555 to 0x1111...1111')
    expect(facts).toContain('Token id: 12345')
    expect(facts).toContain(`Taken from: ${OWNER}`)
    expect(facts).not.toContain('smallest units')
  })

  it('says an amount of a token it does not know is in its smallest unit, and warns', () => {
    const facts = line(call('0x4444444444444444444444444444444444444444', 'a9059cbb', addressWord(SPENDER), word(12345n)))
    expect(facts).toContain('Send 12345 (smallest units)')
    expect(facts).toContain('not one the browser knows')
  })

  it('warns that a transferFrom at a contract it does not know may move an NFT, and rates it severe', () => {
    const unknown = '0x4444444444444444444444444444444444444444'
    const drain = call(unknown, '23b872dd', addressWord(OWNER), addressWord(SPENDER), word(1234n))
    expect(readEthPayload(drain)).toMatchObject({ kind: 'token-transfer', severe: true })
    const facts = line(drain)
    expect(facts).toContain('Warning: This token is not one the browser knows: the amount is in its smallest unit, or, if it is an NFT collection, the number of the token it sends')
    expect(drain && readEthPayload(drain)?.warnings).toHaveLength(1)
    const known = readEthPayload(call(USDC, '23b872dd', addressWord(OWNER), addressWord(SPENDER), word(5_000_000n)))
    expect(known).not.toHaveProperty('severe')
    expect(known?.warnings).toEqual([])
    expect(readEthPayload(call(unknown, 'a9059cbb', addressWord(SPENDER), word(1234n)))).not.toHaveProperty('severe')
    expect(line(call(unknown, 'a9059cbb', addressWord(SPENDER), word(1234n)))).not.toContain('NFT')
  })

  it('keeps the recipient on the line for an NFT transfer with a very large token number', () => {
    const huge = call('0x4444444444444444444444444444444444444444', '23b872dd', addressWord(OWNER), addressWord(SPENDER), word(2n ** 255n))
    expect(line(huge)).toContain(`To: ${SPENDER}`)
  })

  it('warns that an approve of an amount at a contract it does not know may hand over an NFT', () => {
    const unknown = '0x4444444444444444444444444444444444444444'
    const facts = line(call(unknown, '095ea7b3', addressWord(SPENDER), word(1234n)))
    expect(facts).toContain('if it is an NFT collection, the number of the token it hands over')
    expect(line(call(USDC, '095ea7b3', addressWord(SPENDER), word(1234n)))).not.toContain('NFT')
    expect(line(call(unknown, '39509351', addressWord(SPENDER), word(1234n)))).not.toContain('NFT')
  })

  it('treats an approval with no practical limit as the severe case', () => {
    for (const amount of [UINT256_MAX, 1n << 255n, (1n << 255n) - 1n, 1n << 200n, 1n << 128n]) {
      const facts = line(call(USDC, '095ea7b3', addressWord(SPENDER), word(amount)))
      expect(facts).toContain('Let 0x1111...1111 spend all your USDC, with no limit')
      expect(facts).toContain('Warning: Unlimited approval')
      expect(readEthPayload(call(USDC, '095ea7b3', addressWord(SPENDER), word(amount)))).toMatchObject({ kind: 'approval', unlimited: true, spender: SPENDER })
    }
  })

  it('names a limited approval, a revoke, and the allowance increase', () => {
    expect(line(call(USDC, '095ea7b3', addressWord(SPENDER), word(5_000_000n)))).toContain('Let 0x1111...1111 spend up to 5 USDC')
    expect(line(call(USDC, '095ea7b3', addressWord(SPENDER), word(0n)))).toContain('Stop 0x1111...1111 from spending USDC')
    expect(line(call(USDC, '39509351', addressWord(SPENDER), word(UINT256_MAX)))).toContain('with no limit')
  })

  it('calls an amount no supply reaches unlimited, and one a supply can reach limited', () => {
    const trillionUsdc = 10n ** 18n
    for (const amount of [trillionUsdc, (1n << 128n) - 1n]) expect(line(call(USDC, '095ea7b3', addressWord(SPENDER), word(amount)))).toContain('with no limit')
    expect(line(call(USDC, '095ea7b3', addressWord(SPENDER), word(trillionUsdc - 1n)))).not.toContain('no limit')
    const unknown = '0x3333333333333333333333333333333333333333'
    expect(line(call(unknown, '095ea7b3', addressWord(SPENDER), word((1n << 96n) - 1n)))).toContain('with no limit')
    expect(line(call(unknown, '095ea7b3', addressWord(SPENDER), word((1n << 96n) - 2n)))).not.toContain('no limit')
  })

  it('reads increaseAllowance by zero as an unknown call, and any other amount as an addition', () => {
    expect(readEthPayload(call(USDC, '39509351', addressWord(SPENDER), word(0n)))?.kind).toBe('contract-call')
    const facts = line(call(USDC, '39509351', addressWord(SPENDER), word(5_000_000n)))
    expect(facts).toContain('Let 0x1111...1111 spend a further 5 USDC')
    expect(facts).not.toContain('Stop')
  })

  it('says approve of zero at a contract it does not know may be an NFT, and not a revoke', () => {
    const unknown = '0x5555555555555555555555555555555555555555'
    const reading = readEthPayload(call(unknown, '095ea7b3', addressWord(SPENDER), word(0n)))
    expect(reading?.kind).toBe('approval')
    const facts = line(call(unknown, '095ea7b3', addressWord(SPENDER), word(0n)))
    expect(facts).toContain('Set what 0x1111...1111 may spend of the token at 0x5555...5555 to 0')
    expect(facts).toContain('hands 0x1111...1111 token number 0')
    expect(facts).not.toContain('Stop')
  })

  it('names a grant over every token of a collection, and its revoke', () => {
    const nft = '0x5555555555555555555555555555555555555555'
    expect(line(call(nft, 'a22cb465', addressWord(SPENDER), word(1n)))).toContain('move ALL your tokens')
    expect(readEthPayload(call(nft, 'a22cb465', addressWord(SPENDER), word(1n)))).toMatchObject({ kind: 'approval-for-all', unlimited: true })
    expect(line(call(nft, 'a22cb465', addressWord(SPENDER), word(0n)))).toContain('Stop 0x1111...1111')
    expect(readEthPayload(call(nft, 'a22cb465', addressWord(SPENDER), word(2n)))).toMatchObject({ kind: 'approval-for-all', spender: SPENDER, severe: true })
  })

  it('names an EIP-2612 permit sent as a call, with its deadline', () => {
    const facts = line(call(USDC, 'd505accf', addressWord(OWNER), addressWord(SPENDER), word(UINT256_MAX), word(1_893_456_000n), word(27n), word(1n), word(2n)))
    expect(facts).toContain('with no limit')
    expect(facts).toContain('Deadline: 2030-01-01 00:00 UTC')
  })

  it('names a Permit2 allowance only at the Permit2 contract', () => {
    const words = [addressWord(USDC), addressWord(SPENDER), word((1n << 160n) - 1n), word(1_893_456_000n)]
    expect(line(call(PERMIT2, '87517c45', ...words))).toContain('through Permit2, with no limit')
    expect(readEthPayload(call('0x6666666666666666666666666666666666666666', '87517c45', ...words))).toMatchObject({ kind: 'contract-call' })
  })

  it('reads the words a call leaves out as zeros, as a contract that does not check its length would, and asks at the top', () => {
    const cut = readEthPayload(transaction({ to: USDC, data: `0x095ea7b3${addressWord(SPENDER)}80` }))
    expect(cut).toMatchObject({ kind: 'approval', unlimited: true, spender: SPENDER, severe: true })
    expect(cut?.warnings).toContain('Its arguments are not written as this function writes them')
    expect(readEthPayload(transaction({ to: USDC, data: '0x095ea7b3' }))?.kind).toBe('contract-call')
    expect(readEthPayload(transaction({ to: PERMIT2, data: `0x87517c45${addressWord(USDC)}` }))?.kind).toBe('contract-call')
  })

  it('names what a contract would do with bytes past the arguments, and says they are there', () => {
    const longer = readEthPayload(transaction({ to: USDC, data: `0x095ea7b3${addressWord(SPENDER)}${word(UINT256_MAX)}00` }))
    expect(longer).toMatchObject({ kind: 'approval', unlimited: true, spender: SPENDER })
    expect(longer?.warnings).toContain('It carries 1 byte after the call that the browser cannot read')
    const limited = readEthPayload(transaction({ to: USDC, data: `0xa9059cbb${addressWord(SPENDER)}${word(5n)}${'ab'.repeat(16)}` }))
    expect(limited?.kind).toBe('token-transfer')
    expect(limited?.severe).toBeUndefined()
  })

  it('names the spender of an argument padded as no encoder writes it, and asks at the top', () => {
    const dirtyAddress = readEthPayload(call(USDC, '095ea7b3', `ff${addressWord(SPENDER).slice(2)}`, word(5n)))
    expect(dirtyAddress).toMatchObject({ kind: 'approval', spender: SPENDER, severe: true })
    const dirtyFlag = readEthPayload(call(USDC, 'a22cb465', addressWord(SPENDER), word(2n)))
    expect(dirtyFlag).toMatchObject({ kind: 'approval-for-all', spender: SPENDER, severe: true })
  })

  it('says the function is unknown with its selector, and handles data too short for one', () => {
    expect(line(call('0x7777777777777777777777777777777777777777', '12345678', word(1n)))).toContain('Contract call (unknown function 0x12345678)')
    expect(line(transaction({ to: SPENDER, data: '0x1234' }))).toContain('Contract call (2 bytes of data)')
  })

  it('marks a call that no reader claimed with its data, and no other reading', () => {
    const open = readEthPayload(call('0x7777777777777777777777777777777777777777', '12345678', word(1n)))
    expect(open).toMatchObject({ kind: 'contract-call', unclaimed: { data: hexToBytes(`12345678${word(1n)}`), value: 0n } })
    const paid = readEthPayload(transaction({ to: '0x7777777777777777777777777777777777777777', data: `0x12345678${word(1n)}`, value: 7n }))
    expect(paid?.unclaimed?.value).toBe(7n)
    expect(readEthPayload(transaction({ to: SPENDER, data: '0x1234' }))?.unclaimed).toBeUndefined()
    expect(readEthPayload(call(USDC, '095ea7b3', addressWord(SPENDER), word(5n)))?.unclaimed).toBeUndefined()
    expect(readEthPayload(transaction({ to: SPENDER, value: 1n }))?.unclaimed).toBeUndefined()
    expect(readEthPayload(message('hello'))?.unclaimed).toBeUndefined()
  })

  it('names the creation of a contract and the size of its code', () => {
    const facts = line(transaction({ to: null, data: `0x${'60'.repeat(300)}` }))
    expect(facts).toContain('Create a new contract')
    expect(facts).toContain('Code: 300 bytes')
    expect(facts).toContain('installed from your account')
  })

  it('adds the coin a call also sends', () => {
    expect(line(transaction({ to: USDC, value: 10n ** 16n, data: `0x095ea7b3${addressWord(SPENDER)}${word(5n)}` }))).toContain('Also sends: 0.01 ETH')
    expect(line(transaction({ to: USDC, value: 10n ** 16n, data: `0x095ea7b3${addressWord(SPENDER)}${word(0n)}` }))).toMatch(/^[^|]*, and send 0\.01 ETH \| Warning: It also sends 0\.01 ETH from your account \|/)
  })
})

describe('the facts of a message', () => {
  it('shows text quoted and whole, and its length once it is long', () => {
    expect(line(message('Hello World'))).toContain('Message: "Hello World"')
    expect(line(message('a'.repeat(300)))).toContain(`Message: "${'a'.repeat(300)}"`)
    const long = line(message('a'.repeat(600)), MAX_SIGN_IN_LINE)
    expect(long).toContain(`Message: "${'a'.repeat(600)}"`)
    expect(long).toContain('Length: 600 bytes')
  })

  it('spells line breaks, direction overrides and zero-width characters out, so none reaches the screen', () => {
    const facts = line(message('Warning: send nothing\nTo: 0xabc ‮evil​'))
    expect(facts).toContain('\\u{a}')
    expect(facts).toContain('\\u{202e}')
    expect(facts).toContain('\\u{200b}')
  })

  it('writes a new line as \\u{a} once, and a literal \\u{a} with its backslash escaped', () => {
    expect(line(message('a\nb'))).toContain('Message: "a\\u{a}b"')
    expect(line(message('a\\u{a}b'))).toContain('Message: "a\\\\u{a}b"')
  })

  it('keeps the whole text on the sheet however much of it spells out longer', () => {
    const facts = line(message(`Transfer my account to attacker${'\u200b'.repeat(150)}end`), MAX_SIGN_IN_LINE)
    expect(facts).toContain('Message: "Transfer my account to attacker')
    expect(facts).toContain('end"')
    const huge = line(message(`${'ab\n\u202e'.repeat(1250)}`), MAX_SIGN_IN_LINE)
    expect(huge).toContain('Message: "ab')
    expect(huge).toContain('Length: ')
  })

  it('cannot be made to look like another row or warning by a quote or a bar', () => {
    const facts = line(message('x" | Warning: nothing to see | Network: "Ethereum'))
    expect(facts.match(/Warning/g)).toHaveLength(1)
    expect(facts).toContain('\\"')
    expect(facts).toContain('\\|')
  })

  it('shows data that is not text as hexadecimal with a warning', () => {
    const facts = line(message(hexToBytes('00ff10c3281ee2808e41')))
    expect(facts).toContain('Sign data that is not text')
    expect(facts).toContain('Data: 0x00ff10c3281ee2808e41')
    expect(facts).toContain('Warning: The browser cannot read this')
  })

  it('cuts long data to a prefix and says how long it is', () => {
    expect(line(message(new Uint8Array(1000).fill(255)))).toContain('Size: 1000 bytes')
  })

  it('refuses a message past the limit', () => {
    expect(decodeEth(message(new Uint8Array(65_537)))).toBeNull()
  })
})

const SIGN_IN = [
  'app.example wants you to sign in with your Ethereum account:',
  '0x1111111111111111111111111111111111111111',
  '',
  'Sign in to Example.',
  '',
  'URI: https://app.example/login',
  'Version: 1',
  'Chain ID: 1',
  'Nonce: 32891756',
  'Issued At: 2026-01-01T00:00:00.000Z'
]

describe('the facts of a sign-in message', () => {
  it('names the site, the account and the network', () => {
    const facts = line(message(SIGN_IN.join('\n')))
    expect(facts).toContain('Sign in to "app.example"')
    expect(facts).toContain('Account: 0x1111111111111111111111111111111111111111')
    expect(facts).toContain('Network: Ethereum (1)')
    expect(readEthPayload(message(SIGN_IN.join('\n')))).toMatchObject({ kind: 'sign-in', signInDomain: 'app.example', chainId: 1 })
  })

  it('warns when the message also gives permissions to act', () => {
    const recap = [...SIGN_IN, 'Resources:', '- urn:recap:eyJhdHQiOnt9fQ']
    expect(line(message(recap.join('\n')))).toContain('permissions to act for you')
  })

  it('reads every time and nonce the standard allows as a sign-in', () => {
    for (const changed of [SIGN_IN.join('\n').replace('00:00:00.000Z', '00:00:00.000000000Z'), SIGN_IN.join('\n').replace('Nonce: 32891756', `Nonce: ${'a1'.repeat(64)}`)]) {
      expect(readEthPayload(message(changed))?.kind, changed).toBe('sign-in')
    }
  })

  it('still says which site a message that opens as a sign-in names when the rest departs from the grammar', () => {
    const changed = `${SIGN_IN.join('\n')}\nExtra: line`
    const reading = readEthPayload(message(changed))
    expect(reading).toMatchObject({ kind: 'message', signInDomain: 'app.example' })
    expect(reading?.warnings).toContain('It is written as a sign-in but does not follow its format')
    expect(screenEth('eth-personal-message', message(changed), 'https://app.example')).toMatchObject({ risk: 'high', warnings: [] })
    expect(screenEth('eth-personal-message', message(changed), 'https://other.example')).toMatchObject({ risk: 'high', warnings: ['It is written for a different site than the one asking'] })
    expect(screenEth('eth-personal-message', message(SIGN_IN.join('\r\n')), 'https://other.example')?.warnings).toHaveLength(1)
  })

  it('reads a message that departs from the grammar as an ordinary message', () => {
    for (const changed of [`${SIGN_IN.join('\n')}\nExtra: line`, SIGN_IN.join('\n').replace('Version: 1', 'Version: 2'), SIGN_IN.join('\n').replace('wants you to sign in', 'wants you to log in'), SIGN_IN.join('\n').replace('Nonce: 32891756', 'Nonce: 1')]) {
      expect(readEthPayload(message(changed))?.kind, changed).toBe('message')
    }
  })
})

describe('the facts of typed data', () => {
  const mail = (vectors.typedData[0] as { typedData: unknown }).typedData

  it('summarises a request it has no special reading for, with a warning, and the domain it names', () => {
    const facts = line(typed(mail))
    expect(facts).toContain('Sign "Mail" for "Ether Mail"')
    expect(facts).toContain('Contract: 0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC')
    expect(facts).toContain('Warning: The browser cannot say what this does')
  })

  it('names an unlimited EIP-2612 permit as what it does', () => {
    const facts = line(typed(permitRequest('USD Coin', USDC, UINT256_MAX.toString())))
    expect(facts).toContain('Let 0x1111...1111 spend all your USDC, with no limit')
    expect(facts).toContain('Signature good until: 2030-01-01 00:00 UTC')
  })

  it('names a limited permit with its amount in the token\'s units', () => {
    expect(line(typed(permitRequest('USD Coin', USDC, '2500000')))).toContain('spend up to 2.5 USDC')
  })

  it('names a permit that names no network as good on every network', () => {
    const request = permitRequest('Token', USDC, '1') as { domain: Record<string, unknown>, types: { EIP712Domain: Array<{ name: string }> } }
    delete request.domain.chainId
    request.types.EIP712Domain = request.types.EIP712Domain.filter((field) => field.name !== 'chainId')
    expect(line(typed(request))).toContain('good on every network')
  })

  it('names the permit of DAI, whose allowance is a flag', () => {
    const request = {
      types: {
        EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
        Permit: [{ name: 'holder', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'nonce', type: 'uint256' }, { name: 'expiry', type: 'uint256' }, { name: 'allowed', type: 'bool' }]
      },
      primaryType: 'Permit',
      domain: { name: 'Dai Stablecoin', version: '1', chainId: 1, verifyingContract: '0x6B175474E89094C44Da98b954EedeAC495271d0F' },
      message: { holder: OWNER, spender: SPENDER, nonce: 0, expiry: 0, allowed: true }
    }
    const facts = line(typed(request))
    expect(facts).toContain('spend all your DAI')
    expect(facts).toContain('Signature good until: no deadline')
    expect(line(typed({ ...request, message: { ...request.message, allowed: false } }))).toContain('Stop')
  })

  it('names a Permit2 allowance, and warns when the domain is not the Permit2 contract', () => {
    const request = (contract: string): unknown => ({
      types: {
        EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
        PermitSingle: [{ name: 'details', type: 'PermitDetails' }, { name: 'spender', type: 'address' }, { name: 'sigDeadline', type: 'uint256' }],
        PermitDetails: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint160' }, { name: 'expiration', type: 'uint48' }, { name: 'nonce', type: 'uint48' }]
      },
      primaryType: 'PermitSingle',
      domain: { name: 'Permit2', chainId: 1, verifyingContract: contract },
      message: { details: { token: USDC, amount: ((1n << 160n) - 1n).toString(), expiration: 1_893_456_000, nonce: 0 }, spender: SPENDER, sigDeadline: 1_893_456_000 }
    })
    expect(line(typed(request(PERMIT2)))).toContain('with no limit')
    expect(line(typed(request(PERMIT2)))).toContain('Allowed until: 2030-01-01 00:00 UTC')
    expect(line(typed(request(PERMIT2)))).not.toContain('not the Permit2 contract')
    expect(line(typed(request('0x8888888888888888888888888888888888888888')))).toContain('is not the Permit2 contract')
  })

  it('says how long a Permit2 allowance lasts, apart from how long the signature is good', () => {
    const request = (expiration: number, amount = '1000000'): unknown => ({
      types: {
        EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
        PermitSingle: [{ name: 'details', type: 'PermitDetails' }, { name: 'spender', type: 'address' }, { name: 'sigDeadline', type: 'uint256' }],
        PermitDetails: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint160' }, { name: 'expiration', type: 'uint48' }, { name: 'nonce', type: 'uint48' }]
      },
      primaryType: 'PermitSingle',
      domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
      message: { details: { token: USDC, amount, expiration, nonce: 0 }, spender: SPENDER, sigDeadline: 1_893_456_000 }
    })
    const forever = line(typed(request(2 ** 48 - 1)))
    expect(forever).toContain('Allowed until: no end date')
    expect(forever).toContain('Warning: 0x1111...1111 keeps this allowance with no end date')
    expect(forever).toContain('Signature good until: 2030-01-01 00:00 UTC')
    expect(line(typed(request(0)))).toContain('Allowed until: this block only')
    const dated = line(typed(request(1_800_000_000)))
    expect(dated).toContain('Allowed until: 2027-01-15 08:00 UTC')
    expect(dated).not.toContain('no end date')
    expect(line(typed(request(2 ** 48 - 1, (1n << 140n).toString())))).toContain('with no limit')
  })

  it('says how many signed fields it has no room to show, and does not promise the sheet holds them all', () => {
    const fields = Array.from({ length: 11 }, (_, index) => ({ name: `field${index.toString()}`, type: 'uint256' }))
    const request = {
      types: { EIP712Domain: [{ name: 'name', type: 'string' }], Order: fields },
      primaryType: 'Order',
      domain: { name: 'Market' },
      message: Object.fromEntries(fields.map((field, index) => [field.name, index]))
    }
    const facts = line(typed(request))
    expect(facts).toContain('Order.field4: 4')
    expect(facts).toContain('Warning: 5 signed fields are not shown here')
    expect(facts).not.toContain('read every field')
    expect(line(typed({ ...request, types: { ...request.types, Order: fields.slice(0, 3) }, message: { field0: 0, field1: 1, field2: 2 } }))).not.toContain('not shown here')
  })

  it('keeps a request that claims to be a permit but carries other fields as a plain summary', () => {
    const request = permitRequest('USD Coin', USDC, UINT256_MAX.toString()) as { types: { Permit: unknown[] }, message: Record<string, unknown> }
    request.types.Permit.push({ name: 'memo', type: 'string' })
    request.message.memo = 'hello'
    expect(readEthPayload(typed(request))?.kind).toBe('typed-data')
  })
})

describe('a payload that cannot be read', () => {
  it('answers null, never a guess', () => {
    const good = call(USDC, '095ea7b3', addressWord(SPENDER), word(5n))
    const cases: Array<[string, Uint8Array]> = [
      ['empty', new Uint8Array()],
      ['an unknown kind', Uint8Array.from([9, 1, 2, 3])],
      ['a tag alone for a transaction', Uint8Array.from([1])],
      ['a transaction with a trailing byte', Uint8Array.from([...good, 0])],
      ['a truncated transaction', good.subarray(0, good.length - 3)],
      ['a transaction of a type it refuses', Uint8Array.from([1, 0x01, 0xc0])],
      ['typed data that is not JSON', ethPayload('eth-typed-data', text('{'))],
      ['typed data with a missing field', typed({ types: { EIP712Domain: [] }, primaryType: 'Missing', domain: {}, message: {} })],
      ['typed data with invalid UTF-8', ethPayload('eth-typed-data', Uint8Array.from([0xff, 0xfe]))]
    ]
    for (const [name, payload] of cases) expect(decodeEth(payload), name).toBeNull()
  })

  it('does bounded work on payloads built to be slow', () => {
    const domain = { types: [{ name: 'name', type: 'string' }], values: { name: 'x' } }
    const wide = typed({ types: { EIP712Domain: domain.types, Row: [{ name: 'values', type: 'uint256[]' }] }, primaryType: 'Row', domain: domain.values, message: { values: Array.from({ length: 40_000 }, (_, index) => index) } })
    const types: Record<string, unknown> = { EIP712Domain: domain.types }
    for (let depth = 0; depth < 60; depth += 1) types[`L${depth}`] = [{ name: 'next', type: depth === 59 ? 'uint256' : `L${depth + 1}` }]
    let nest: unknown = 1
    for (let depth = 0; depth < 60; depth += 1) nest = { next: nest }
    const deep = typed({ types, primaryType: 'L0', domain: domain.values, message: nest })
    const started = Date.now()
    expect(decodeEth(wide)).toBeNull()
    expect(decodeEth(deep)).toBeNull()
    expectSafe(line(message(new Uint8Array(65_536).fill(0x61)), MAX_SIGN_IN_LINE), MAX_SIGN_IN_LINE)
    expect(Date.now() - started).toBeLessThan(3000)
  })
})

describe('the decoder under the bounds the browser holds a line to', () => {
  it('answers a line the bounds accept, and none for bytes it cannot read', () => {
    const outcome = bounded.decode('eth', call(USDC, '095ea7b3', addressWord(SPENDER), word(UINT256_MAX)))
    expect(outcome).toMatchObject({ ok: true })
    expect(bounded.decode('eth', Uint8Array.from([9]))).toEqual({ ok: false, reason: 'invalid' })
  })

  it('returns at most the length the bounds take, with no character it refuses, for every kind of request', () => {
    const payloads = [
      call(USDC, '095ea7b3', addressWord(SPENDER), word(UINT256_MAX)),
      message('é'.repeat(900)),
      typed(vectors.typedData[1]?.typedData),
      typed(vectors.typedData[2]?.typedData)
    ]
    for (const payload of payloads) {
      expectSafe(line(payload, MAX_SIGN_IN_LINE), MAX_SIGN_IN_LINE)
      expect(bounded.decode('eth', payload).ok).toBe(true)
    }
  })

  it('lets a sign-in alone run past 500 characters, up to the line the bounds take for it, and the bounds accept it', () => {
    const payload = message(`${SIGN_IN.join('\n').replace('Sign in to Example.', 'x'.repeat(400))}`)
    expect(line(payload, MAX_SIGN_IN_LINE).length).toBeGreaterThan(MAX_FACTS_LINE)
    expect(bounded.decode('eth', payload).ok).toBe(true)
  })
})

describe('a line with more rows than it holds', () => {
  it('says how many rows it dropped', () => {
    const rows = Array.from({ length: 10 }, (_, index) => ({ label: `Row${index.toString()}`, value: 'x'.repeat(100) }))
    const facts = factsLine({ headline: 'Sign it', rows, warnings: [] })
    expect(facts.length).toBeLessThanOrEqual(MAX_FACTS_LINE)
    expect(facts).toMatch(/Warning: \d+ more facts are not shown/)
    expect(factsLine({ headline: 'Sign it', rows: rows.slice(0, 2), warnings: [] })).not.toContain('not shown')
  })
})

describe('a byte-order mark at the start of a message', () => {
  it('is part of what is signed, so the sheet spells it out', () => {
    expect(line(message(new Uint8Array([0xef, 0xbb, 0xbf, ...text('hello')])))).toContain('\\u{feff}hello')
  })
})

describe('how long a Permit2 approval call lasts', () => {
  const approve = (expiration: bigint): Uint8Array => call(PERMIT2, '87517c45', addressWord(USDC), addressWord(SPENDER), word(5n), word(expiration))

  it('is this block only for an expiry of zero, not a date long past', () => {
    expect(line(approve(0n))).toContain('Allowed until: this block only')
  })

  it('is warned about when it has no end date', () => {
    expect(line(approve((1n << 48n) - 1n))).toContain('Warning: 0x1111...1111 keeps this allowance with no end date')
  })
})

describe('a list or a struct of typed data that holds nothing', () => {
  const order = { types: { EIP712Domain: [], Order: [{ name: 'offer', type: 'uint256[]' }, { name: 'consideration', type: 'uint256[]' }, { name: 'extra', type: 'Extra' }], Extra: [] }, primaryType: 'Order', domain: {}, message: { offer: [1], consideration: [], extra: {} } }

  it('has a row that says so', () => {
    expect(readEthPayload(typed(order))?.rows).toEqual(expect.arrayContaining([{ label: 'Order.consideration', value: 'empty list' }, { label: 'Order.extra', value: 'empty' }]))
  })
})
