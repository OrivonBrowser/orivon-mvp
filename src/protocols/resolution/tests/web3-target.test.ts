import { describe, expect, it } from 'vitest'
import { parseWeb3Target } from '../web3-target.js'

describe('parseWeb3Target', () => {
  const ADDRESS = `0x${'ab'.repeat(20)}`

  it('reads the contract of ERC-6821 in each spelling a record has, in lower case, on Ethereum when no chain is named', () => {
    for (const value of [ADDRESS, ADDRESS.toUpperCase().replace('0X', '0x'), `eth:${ADDRESS}`, `ETH:${ADDRESS}`, `web3://${ADDRESS}`, `web3://${ADDRESS}:1`, `web3://${ADDRESS}:eth`]) {
      expect(parseWeb3Target(value), value).toEqual({ address: ADDRESS, chain: 'eth' })
    }
  })

  it('reads a contract that keeps its files in EthStorage as its own chain', () => {
    for (const value of [`es-m:${ADDRESS}`, `web3://${ADDRESS}:333`, `web3://${ADDRESS}:es-m`]) {
      expect(parseWeb3Target(value), value).toEqual({ address: ADDRESS, chain: 'es-m' })
    }
  })

  it('keeps the chain of a contract on any other as written in lower case, for the words of a refusal, and a name that is a property of every object is only a label', () => {
    expect(parseWeb3Target(`oeth:${ADDRESS}`)).toEqual({ address: ADDRESS, chain: 'oeth' })
    expect(parseWeb3Target(`web3://${ADDRESS}:10`)).toEqual({ address: ADDRESS, chain: '10' })
    expect(parseWeb3Target(`Base:${ADDRESS}`)).toEqual({ address: ADDRESS, chain: 'base' })
    expect(parseWeb3Target(`constructor:${ADDRESS}`)).toEqual({ address: ADDRESS, chain: 'constructor' })
  })

  it('refuses everything else: a name, a path, a query, a short address, spaces, a leading zero chain', () => {
    for (const value of ['', 'vitalik.eth', `web3://${ADDRESS}/`, `web3://${ADDRESS}/index.html`, `web3://${ADDRESS}?x=1`, `web3://${ADDRESS}#x`, `web3://${ADDRESS.slice(0, -1)}`, `${ADDRESS}0`, ` ${ADDRESS}`, `${ADDRESS} `, `web3://${ADDRESS}:`, `web3://${ADDRESS}:01`, `web3://${ADDRESS}:1:2`, `Web3://${ADDRESS}`, `:${ADDRESS}`, `a b:${ADDRESS}`]) {
      expect(parseWeb3Target(value), value).toBeUndefined()
    }
  })
})
