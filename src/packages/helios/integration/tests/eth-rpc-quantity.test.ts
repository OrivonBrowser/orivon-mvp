// An amount the host reads from a page is a quantity of up to 256 bits, the same form the standard modules hold an amount to, so a simulated call
// can carry a value past what 64 bits hold (about 18.4 ether). A block number stays a quantity of 64 bits: no chain has a block past them.

import { describe, expect, it } from 'vitest'
import { QUANTITY } from '../../../../standards/type-spec.js'
import { answerEthRpc } from '../eth-rpc.js'
import type { EthSource } from '../eth-rpc.js'
import { ethRpcRefusal, HEX_BLOCK_NUMBER, HEX_QUANTITY } from '../eth-rpc-params.js'
import type { HostRequest } from '../../../../protocols/verifier-host/protocol.js'
import { ANSWER, CONTRACT, PLAIN_CALL } from '../../../../../test/support/eth-rpc-fixture.ts'

const ADDRESS = '0x00000000000000000000000000000000000000a1'
const hexOf = (digits: number, digit = 'f'): string => `0x${digit.repeat(digits)}`
const AMOUNT_FIELDS = ['value', 'gas', 'gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas', 'nonce']
const simulate = (field: string, amount: unknown): string | undefined => ethRpcRefusal('eth_call', [{ to: ADDRESS, [field]: amount }, 'latest'])

describe('an amount in a simulated transaction', () => {
  it.each(AMOUNT_FIELDS)('%s is accepted from zero up to 64 hex digits, the bound of 256 bits', (field) => {
    for (const amount of ['0x0', '0x1', '0xA', hexOf(16), hexOf(17), hexOf(64), `0x1${'0'.repeat(63)}`]) expect(simulate(field, amount), amount).toBeUndefined()
  })

  it.each(AMOUNT_FIELDS)('%s is refused one digit past 256 bits, with a leading zero, or in any other form', (field) => {
    for (const amount of [hexOf(65), `0x1${'0'.repeat(64)}`, '0x', '0x00', '0x01', `0x0${'f'.repeat(63)}`, 'ff', '255', 255, null, true, '0xg', '-0x1']) expect(simulate(field, amount), String(amount)).toMatch(/transaction is not valid/)
  })

  it('takes 20 ether as a value, which 64 bits could not hold', () => {
    const twentyEther = '0x1158e460913d00000'
    expect(BigInt(twentyEther)).toBeGreaterThan(2n ** 64n)
    expect(simulate('value', twentyEther)).toBeUndefined()
  })

  it('takes a storage slot as a quantity of up to 256 bits, or as a hash', () => {
    expect(ethRpcRefusal('eth_getStorageAt', [ADDRESS, hexOf(64)])).toBeUndefined()
    expect(ethRpcRefusal('eth_getStorageAt', [ADDRESS, hexOf(65)])).toMatch(/the slot is not valid/)
  })

  it('still holds the count of blocks of a fee history between one and the most it serves, however many digits it is written in', () => {
    expect(ethRpcRefusal('eth_feeHistory', ['0x400', 'latest'])).toBeUndefined()
    expect(ethRpcRefusal('eth_feeHistory', ['0x401', 'latest'])).toMatch(/block count is not valid/)
    expect(ethRpcRefusal('eth_feeHistory', [hexOf(64), 'latest'])).toMatch(/block count is not valid/)
  })
})

describe('a block number', () => {
  it('stays at 64 bits: sixteen hex digits are a block, seventeen are not', () => {
    expect(ethRpcRefusal('eth_getBalance', [ADDRESS, hexOf(16)])).toBeUndefined()
    expect(ethRpcRefusal('eth_getBalance', [ADDRESS, hexOf(17)])).toMatch(/the block is not valid/)
    expect(ethRpcRefusal('eth_getLogs', [{ fromBlock: hexOf(16), toBlock: 'latest' }])).toBeUndefined()
    expect(ethRpcRefusal('eth_getLogs', [{ fromBlock: '0x1', toBlock: hexOf(17) }])).toMatch(/the filter is not valid/)
    expect(ethRpcRefusal('eth_getBlockByNumber', [hexOf(17), false])).toMatch(/the block is not valid/)
  })

  it('has the same form as an amount below 64 bits: no leading zero, 0x0 for zero', () => {
    for (const block of ['0x', '0x00', '0x0001', '1']) expect(ethRpcRefusal('eth_getBalance', [ADDRESS, block]), block).toMatch(/the block is not valid/)
    expect(HEX_BLOCK_NUMBER.test('0x0')).toBe(true)
  })
})

describe('the form of a quantity', () => {
  // The standard modules hold an amount to `QUANTITY` (src/standards/type-spec.ts); the host reads the same form, and this is what keeps the two together.
  const vectors = [
    '0x', '0x0', '0x00', '0x1', '0x01', '0xf', '0xF', '0xg', '0x-1', '0x 1', 'ff', '', '0x0x1',
    ...[1, 15, 16, 17, 63, 64, 65, 66].flatMap((digits) => [hexOf(digits), `0x1${'0'.repeat(digits - 1)}`, `0x0${'f'.repeat(digits)}`])
  ]

  it('is the form of the standard modules\' quantity', () => {
    for (const vector of vectors) expect(HEX_QUANTITY.test(vector), vector).toBe(QUANTITY.test(vector))
  })

  it('has both edges: 0x0 and 64 hex digits are quantities, and nothing past them', () => {
    expect([HEX_QUANTITY.test('0x0'), HEX_QUANTITY.test(hexOf(64)), HEX_QUANTITY.test(hexOf(65)), HEX_QUANTITY.test('0x')]).toEqual([true, true, false, false])
  })
})

describe('a simulated call that carries a value past 64 bits', () => {
  const read = (value: string): Extract<HostRequest, { kind: 'eth-rpc' }> => ({ kind: 'eth-rpc', method: 'eth_call', params: [{ to: CONTRACT, data: PLAIN_CALL, value }, 'latest'] })

  it.each(['0x1158e460913d00000', hexOf(64)])('reaches the light client with the value %s, whole', async (value) => {
    const asked: unknown[] = []
    const light: EthSource = {
      provider: {
        request: async ({ method, params }) => {
          if (method === 'eth_getBlockByNumber') return { number: '0x100' }
          asked.push((params as Array<{ value?: string }>)[0]?.value)
          return ANSWER
        }
      },
      status: () => ({ state: 'synced', block: 256, at: 1 }),
      ccipRequest: async () => '0x',
      by: 'helios'
    }

    expect(await answerEthRpc(read(value), light)).toMatchObject({ ok: true, result: ANSWER })
    expect(asked.map((sent) => BigInt(sent as string))).toEqual([BigInt(value)])
  })

  it('is refused past 256 bits, before the light client is asked', async () => {
    let asked = 0
    const light: EthSource = { provider: { request: async () => { asked += 1; return '0x' } }, status: () => ({ state: 'synced', block: 256, at: 1 }), ccipRequest: async () => '0x', by: 'helios' }
    expect(await answerEthRpc(read(hexOf(65)), light)).toMatchObject({ ok: false, failure: 'refused' })
    expect(asked).toBe(0)
  })
})
