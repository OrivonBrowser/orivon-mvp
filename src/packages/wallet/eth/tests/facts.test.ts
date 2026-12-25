import { hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import type { CryptoOperation, PlainValue, SigningSource } from '../../../../wallet/crypto.js'
import { ETH_SCHEME } from '../../../coin-lib/sign-payloads/eth.js'
import { conformanceKey } from '../../../coin-lib/eth/conformance.js'
import type { EthNetCall } from '../../../coin-lib/eth/eth-code.js'
import { addressOfKey } from '../../../coin-lib/eth/tests/vector-rows.js'
import { createEthCrypto } from '../crypto.js'
import { ethFacts } from '../facts.js'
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
