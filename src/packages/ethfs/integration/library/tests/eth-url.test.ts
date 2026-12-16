import { describe, expect, it } from 'vitest'
import { formatEthUrl, parseEthUrl } from '../eth-url.js'

const POINTER = '0x83405fe79875f23fd3114aee3563b931112d175e'

describe('parseEthUrl', () => {
  it('reads the pointer of an eth:// address, lower-cased', () => {
    expect(parseEthUrl(`eth://${POINTER}`)).toBe(POINTER)
    expect(parseEthUrl('eth://0x83405Fe79875F23fd3114aeE3563B931112d175e')).toBe(POINTER)
  })

  it('reads nothing else', () => {
    for (const text of [
      '', 'eth://', 'eth://0x', `ETH://${POINTER}`, `Eth://${POINTER}`, `eth:/${POINTER}`, `eth//${POINTER}`, `https://${POINTER}`, `ipfs://${POINTER}`,
      `eth://${POINTER}/`, `eth://${POINTER}/index.html`, `eth://${POINTER}?a=1`, `eth://${POINTER}#x`, `eth://${POINTER} `, ` eth://${POINTER}`,
      `eth://${POINTER}0`, `eth://${POINTER.slice(0, -1)}`, `eth://${POINTER.slice(2)}`, `eth://0X${POINTER.slice(2)}`, `eth://0x${'g'.repeat(40)}`,
      'eth://snake.svg', 'eth://vitalik.eth', `eth://1/${POINTER}`, `eth://${POINTER}\n`
    ]) expect(parseEthUrl(text), text).toBeUndefined()
  })
})

describe('formatEthUrl', () => {
  it('spells the address one way', () => {
    expect(formatEthUrl('0x83405Fe79875F23fd3114aeE3563B931112d175e')).toBe(`eth://${POINTER}`)
    expect(parseEthUrl(formatEthUrl(POINTER))).toBe(POINTER)
  })

  it('refuses what is not a pointer', () => {
    expect(() => formatEthUrl('0x1234')).toThrow(RangeError)
    expect(() => formatEthUrl('snake.svg')).toThrow(RangeError)
  })
})
