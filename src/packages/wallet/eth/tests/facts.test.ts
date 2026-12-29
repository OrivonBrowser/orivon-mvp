import { hexToBytes } from '@noble/hashes/utils.js'
import { bytesToHex, serializeTransaction } from 'viem'
import { describe, expect, it } from 'vitest'
import type { CryptoOperation, PlainValue, SigningSource } from '../../../../wallet/crypto.js'
import { ETH_SCHEME } from '../../../coin-lib/sign-payloads/eth.js'
import { conformanceKey } from '../../../coin-lib/eth/conformance.js'
import type { EthNetCall } from '../../../coin-lib/eth/eth-code.js'
import { addressOfKey } from '../../../coin-lib/eth/tests/vector-rows.js'
import { ethPayload } from '../../../coin-lib/sign-payloads/eth.js'
import { createEthCrypto } from '../crypto.js'
import { ethFacts } from '../facts.js'
import { screenEth } from '../risk.js'
import { createEthDecoder } from '../../../coin-lib/eth/eth-decoder.js'
import { PINNED_TOKENS } from '../../../coin-lib/eth/tokens.js'
import { encodeExecute, exactOutputPath, inputs, ROUTER_COMMAND } from '../../../coin-lib/eth/uniswap-calls.js'
import { MSG_SENDER, uniswapDeployment } from '../../../coin-lib/eth/uniswap-contracts.js'

const FROM: SigningSource = { accountId: 'a', path: 'm/44\'/60\'/0\'/0/0', scheme: ETH_SCHEME, address: addressOfKey(conformanceKey()) }
const TOKEN = '0x2222222222222222222222222222222222222222'
const word = (hex: string): string => hex.replace(/^0x/, '').padStart(64, '0')
const net: EthNetCall = async (fn) => {
  if (fn === 'chainId') return 1
  throw new Error(`unexpected read ${fn}`)
}
const operation = (name: string, ...args: PlainValue[]): CryptoOperation => ({ name, args })

async function payloadOf (call: CryptoOperation): Promise<Uint8Array> {
  const prepared = await createEthCrypto({ net }).prepare(call, FROM)
  if (!prepared.ok) throw new Error(prepared.reason)
  return prepared.request.payload
}

describe('the facts the Ethereum Crypto says of a request', () => {
  it('says nothing of bytes that are no payload of its kinds', () => {
    expect(ethFacts(new Uint8Array(0))).toBeNull()
    expect(ethFacts(Uint8Array.from([1, 2, 3]))).toBeNull()
  })

  it('reads a message and a transaction into a headline and rows, each within the standard\'s bounds', async () => {
    for (const call of [operation('signMessage', new TextEncoder().encode('Hello')), operation('signTransaction', { chainId: 1, nonce: 0, gas: 21000, maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x0', to: TOKEN, value: '0x1' })]) {
      const facts = ethFacts(await payloadOf(call))
      expect(facts, call.name).not.toBeNull()
      expect(facts?.headline.length).toBeGreaterThan(0)
      expect(facts?.headline.length).toBeLessThanOrEqual(160)
      expect(facts?.rows.length).toBeLessThanOrEqual(80)
      for (const row of facts?.rows ?? []) expect(row.label.length).toBeLessThanOrEqual(40)
      for (const chip of facts?.chips ?? []) expect(chip.text.length).toBeLessThanOrEqual(64)
    }
  })

  it('cuts a warning past the chip\'s bound to a chip and keeps the whole text as a row, so no word is lost', async () => {
    const data = hexToBytes(`095ea7b3${word('3333333333333333333333333333333333333333')}${word('3e8')}`)
    const facts = ethFacts(await payloadOf(operation('signTransaction', { chainId: 1, nonce: 0, gas: 60000, maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x0', to: TOKEN, value: '0x0', data })))
    const long = facts?.rows.find((row) => row.label === 'Warning')
    expect(long?.value.length).toBeGreaterThan(64)
    expect(facts?.chips).toEqual([{ kind: 'caution', text: `${long?.value.slice(0, 61) ?? ''}...` }])
  })
})

const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'
/** A Permit2 batch transfer permit of `amounts` units each, of a different token. */
function batchPermit (grants: ReadonlyArray<{ token: string, amount: string }>): Uint8Array {
  return ethPayload('eth-typed-data', new TextEncoder().encode(JSON.stringify({
    types: {
      EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
      PermitBatchTransferFrom: [{ name: 'permitted', type: 'TokenPermissions[]' }, { name: 'spender', type: 'address' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }],
      TokenPermissions: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }]
    },
    primaryType: 'PermitBatchTransferFrom',
    domain: { name: 'Permit2', chainId: 1, verifyingContract: '0x000000000022D473030F116dDEE9F6B43aC78BA3' },
    message: { permitted: grants, spender: '0x1111111111111111111111111111111111111111', nonce: 0, deadline: 1_893_456_000 }
  })))
}
const otherToken = (index: number): string => `0x${(index + 1).toString(16).padStart(40, '0')}`

describe('a permit for several tokens', () => {
  it('shows every token the person is asked to allow, the last one too', () => {
    const facts = ethFacts(batchPermit([0, 1, 2].map((index) => ({ token: otherToken(index), amount: '1' })).concat({ token: WETH, amount: (50n * 10n ** 18n).toString() })))
    expect(facts?.rows.filter((row) => row.label.startsWith('Allows'))).toHaveLength(4)
    expect(facts?.rows.map((row) => row.value)).toContain('50 WETH')
  })

  it('says how many it cannot show and asks at the top when there are more than the sheet holds', () => {
    const payload = batchPermit(Array.from({ length: 45 }, (_, index) => ({ token: otherToken(index), amount: '1' })))
    const facts = ethFacts(payload)
    expect(facts?.rows.filter((row) => row.label.startsWith('Allows'))).toHaveLength(30)
    expect(facts?.chips.map((chip) => chip.text)).toContain('15 more tokens are not shown')
    expect(facts?.rows.length).toBeLessThanOrEqual(80)
    expect(screenEth('eth-typed-data', payload, undefined)?.risk).toBe('severe')
  })
})

describe('a long message', () => {
  const long = `${'I accept the terms. '.repeat(40)}And I give the site my funds.`
  const sent = ethPayload('eth-personal-message', new TextEncoder().encode(long))

  it('is shown whole, with a caution to read it to the end, and is rated High', () => {
    const facts = ethFacts(sent)
    expect(facts?.rows.find((row) => row.label === 'Message')?.value).toBe(`"${long}"`)
    expect(facts?.chips.map((chip) => chip.text)).toContain(`The message is ${long.length.toString()} characters: read it to the end`)
    expect(screenEth('eth-personal-message', sent, undefined)?.risk).toBe('high')
  })

  it('leaves a short message as it was: Medium, with no caution', () => {
    const short = ethPayload('eth-personal-message', new TextEncoder().encode('Hello'))
    expect(ethFacts(short)?.chips).toEqual([])
    expect(screenEth('eth-personal-message', short, undefined)?.risk).toBe('medium')
  })
})

describe('a call that also sends coin', () => {
  it('says how much, however long the rest of the sheet is', () => {
    const amount = word(((1n << 128n) - 1n).toString(16))
    const data = hexToBytes(`095ea7b3${word('3333333333333333333333333333333333333333')}${amount}`)
    const value = 9_999_999_999_999_999_999n
    const sent = serializeTransaction({ type: 'eip1559', chainId: 1, nonce: 0, gas: 1_000_000n, maxFeePerGas: 500_000_000_000n, maxPriorityFeePerGas: 1n, to: TOKEN, value, data: bytesToHex(data) })
    const facts = ethFacts(ethPayload('eth-transaction', hexToBytes(sent.slice(2))))
    expect(facts?.rows).toContainEqual({ label: 'Also sends', value: '9.999999999999999999 ETH' })
    expect(facts?.rows.map((row) => row.label)).toContain('Fee')
    expect(facts?.chips.map((chip) => chip.text)).not.toContainEqual(expect.stringContaining('not shown'))
  })
})

describe('a headline longer than the standard carries', () => {
  const router = uniswapDeployment(1n)?.router ?? ''
  const token = (symbol: string): string => PINNED_TOKENS.find((entry) => entry.chainId === 1 && entry.symbol === symbol)?.contract ?? ''
  const swap = (out: string): Uint8Array => inputs.swapExactOut(MSG_SENDER, 1_000_000_000n, 2_000_000_000_000_000_000n, exactOutputPath([token('WETH'), token(out)], [500]), true)

  it('is kept whole in a row, so no step of it is lost', async () => {
    let checked = 0
    for (let count = 2; count <= 8; count += 1) {
      const steps = Array.from({ length: count }, (_, at) => swap(at % 2 === 0 ? 'USDC' : 'DAI'))
      const data = encodeExecute(steps.map(() => ROUTER_COMMAND.V3_SWAP_EXACT_OUT), steps, 2_000_000_000n)
      const payload = await payloadOf(operation('signTransaction', { chainId: 1, nonce: 0, gas: 500000, maxFeePerGas: '0x1', maxPriorityFeePerGas: '0x0', to: router, value: '0x0', data }))
      const whole = (createEthDecoder({})(payload) ?? '').split(' | ')[0] ?? ''
      if (whole.length <= 160) continue
      checked += 1
      const facts = ethFacts(payload)
      expect(facts?.headline.length).toBeLessThanOrEqual(160)
      expect(facts?.rows.find((row) => row.label === 'In full')?.value).toBe(whole)
    }
    expect(checked).toBeGreaterThan(0)
  })
})

describe('a signed field too long for its row', () => {
  it('says how long it is, so a cut value is never read as the whole of it', () => {
    const note = `${'a'.repeat(60)}b`
    const facts = ethFacts(ethPayload('eth-typed-data', new TextEncoder().encode(JSON.stringify({
      types: { EIP712Domain: [{ name: 'name', type: 'string' }], Note: [{ name: 'text', type: 'string' }, { name: 'brief', type: 'string' }] },
      primaryType: 'Note',
      domain: { name: 'Example' },
      message: { text: note, brief: 'hello' }
    }))))
    const values = facts?.rows.map((row) => row.value) ?? []
    expect(values.find((value) => value.startsWith('"aaa'))).toContain(`(${note.length.toString()} characters in all)`)
    expect(values).toContain('"hello"')
  })

  it('warns that part of the signed text is not shown, and not for a hash or a short text', () => {
    const typed = (message: Record<string, string>): string[] => {
      const facts = ethFacts(ethPayload('eth-typed-data', new TextEncoder().encode(JSON.stringify({
        types: { EIP712Domain: [{ name: 'name', type: 'string' }], Note: [{ name: 'text', type: 'string' }, { name: 'ref', type: 'bytes32' }] },
        primaryType: 'Note', domain: { name: 'Example' }, message
      }))))
      return JSON.stringify(facts).includes('Part of the signed text') ? ['warned', JSON.stringify(facts)] : ['', JSON.stringify(facts)]
    }
    const ref = `0x${'ab'.repeat(32)}`
    expect(typed({ text: 'a'.repeat(60), ref })[0]).toBe('warned')
    const [warned, drawn] = typed({ text: 'hello', ref })
    expect(warned).toBe('')
    expect(drawn).toContain(ref)
  })
})
