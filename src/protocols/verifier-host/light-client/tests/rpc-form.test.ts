import { describe, expect, it } from 'vitest'
import { inRpcForm } from '../rpc-form.js'

const QUANTITY = /^0x(?:0|[1-9a-f][0-9a-f]*)$/

describe('inRpcForm', () => {
  it('writes the decimal balance Helios answers, on either chain, as a hexadecimal quantity', () => {
    // Measured from the Ethereum client (WETH's balance) and from the Gnosis build (WXDAI's), as each gave it.
    expect(inRpcForm('eth_getBalance', '2111194468315723844016384')).toBe('0x1bf1014da31770d9bd900')
    expect(inRpcForm('eth_getBalance', '40468937782008762008134346')).toBe('0x2179a18358ab3f3840e2ca')
    expect(inRpcForm('eth_getBalance', '0')).toBe('0x0')
    expect(inRpcForm('eth_getBalance', '115792089237316195423570985008687907853269984665640564039457584007913129639935')).toBe(`0x${'f'.repeat(64)}`)
  })

  it('writes the number Helios answers for a transaction count as a hexadecimal quantity', () => {
    expect(inRpcForm('eth_getTransactionCount', 1)).toBe('0x1')
    expect(inRpcForm('eth_getTransactionCount', 0)).toBe('0x0')
    expect(inRpcForm('eth_getTransactionCount', 255)).toBe('0xff')
    expect(inRpcForm('eth_getTransactionCount', 12n)).toBe('0xc')
  })

  it('returns a quantity that is already hexadecimal as it came', () => {
    for (const method of ['eth_getBalance', 'eth_getTransactionCount']) expect(inRpcForm(method, '0x10')).toBe('0x10')
    expect(inRpcForm('eth_getBalance', '0x0')).toBe('0x0')
  })

  it('leaves a value that is no count or decimal amount for the provider to refuse', () => {
    for (const odd of [-1, 1.5, Number.NaN, 2 ** 60, '', ' 5', '5 ', '-5', '1e3', null, undefined, {}, [], true]) {
      expect(inRpcForm('eth_getBalance', odd), String(odd)).toBe(odd)
      expect(inRpcForm('eth_getTransactionCount', odd), String(odd)).toBe(odd)
    }
  })

  it('touches no other method: a decimal-looking string or a number elsewhere is not an amount', () => {
    for (const method of ['eth_blockNumber', 'eth_chainId', 'eth_getCode', 'eth_call', 'eth_gasPrice', 'eth_getLogs', 'eth_getTransactionReceipt']) {
      expect(inRpcForm(method, '12345'), method).toBe('12345')
      expect(inRpcForm(method, 7), method).toBe(7)
    }
    const receipt = { gasUsed: '0x5208', status: '0x1' }
    expect(inRpcForm('eth_getTransactionReceipt', receipt)).toBe(receipt)
  })

  it('always gives a quantity with no leading zero', () => {
    for (const decimal of ['0', '7', '10', '255', '256', '18446744073709551616']) expect(inRpcForm('eth_getBalance', decimal), decimal).toMatch(QUANTITY)
  })
})
