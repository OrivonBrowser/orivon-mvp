// Names on Solana against accounts recorded from the chain: a name with a site, one whose records the program cleared, and one nobody holds.
import { base58, base64 } from '@scure/base'
import { describe, expect, it } from 'vitest'
import { KEYS } from '../records.js'
import { PROGRAM, TOKEN_PROGRAM, propertiesOf, readSolana, recordOf, tokenOf } from '../solana.js'
import type { Ask } from '../servers.js'
import { chains } from './fake-servers.js'
import recorded from './replies.json' with { type: 'json' }

type Accounts = Record<string, { owner: string, data: string } | undefined>
const at = (address: Uint8Array): string => base58.encode(address)
const asking = (accounts: Accounts, asked: string[][] = []): Ask => async (method, params) => { asked.push(params[0] as string[]); return chains(accounts)(method, params) }
const real = recorded.accounts as Accounts

/** A record's account as the program writes it, with `left` after the value as a longer earlier value leaves it. */
function record (value: string, left = ''): { owner: string, data: string } {
  const text = new TextEncoder().encode(value)
  const data = new Uint8Array(12 + text.length + left.length)
  data.set([254, 233, 117, 252, 76, 166, 146, 139])
  new DataView(data.buffer).setUint32(8, text.length, true)
  data.set(text, 12)
  data.set(new TextEncoder().encode(left), 12 + text.length)
  return { owner: PROGRAM, data: base64.encode(data) }
}

describe('the addresses of a name', () => {
  it('are the ones the program gave hat.wif', () => {
    const token = tokenOf('hat', 'wif')
    expect(at(token)).toBe('BeZqTJqZrhGHAHtpep26pfBtGPPwTWsCoLq26gZ4daVE')
    expect(at(recordOf(token, 0n, 'token.BTC.BTC.BTC.address'))).toBe('H3igamFZA1Cz3H35ebdh32jkgnLRwEbGj3HwoUVSA8rx')
  })
})

describe('a name read from its accounts', () => {
  it('has the records the chain holds, in one request of at most ten accounts', async () => {
    const asked: string[][] = []
    await expect(readSolana(['dogofbitcoin', 'wif'])(asking(real, asked))).resolves.toEqual({ 'ipfs.html.value': 'QmR4XgE3MQMbccctyT9qZLLaYAeU3muso4UW27BQTJhy9R' })
    expect(asked.map((each) => each.length)).toEqual([KEYS.length + 2])
    expect(KEYS.length + 2).toBeLessThanOrEqual(10)
  })

  it('is nobody\'s when it has no token, a burnt one, or a label too many', async () => {
    await expect(readSolana(['nobody-holds-this-7f3a91', 'pengu'])(asking(real))).resolves.toBeNull()
    await expect(readSolana(['a', 'dogofbitcoin', 'wif'])(async () => { throw new Error('asked') })).resolves.toBeNull()
    const token = at(tokenOf('dogofbitcoin', 'wif'))
    const burnt = base64.decode((real[token] as { data: string }).data)
    burnt.set(new Uint8Array(8), 36)
    await expect(readSolana(['dogofbitcoin', 'wif'])(asking({ ...real, [token]: { owner: TOKEN_PROGRAM, data: base64.encode(burnt) } }))).resolves.toBeNull()
  })

  it('has the records of the version the program is at, never an earlier one\'s', async () => {
    const token = tokenOf('blamethebeasts', 'wif')
    const version = new DataView(base64.decode((real[at(propertiesOf(token))] as { data: string }).data).buffer).getBigUint64(16, true)
    expect(version).toBe(9n)
    const earlier = { [at(recordOf(token, 0n, 'ipfs.html.value'))]: record('QmEarlier') }
    await expect(readSolana(['blamethebeasts', 'wif'])(asking({ ...real, ...earlier }))).resolves.toEqual({})
    const now = { [at(recordOf(token, version, 'ipfs.html.value'))]: record('QmNow') }
    await expect(readSolana(['blamethebeasts', 'wif'])(asking({ ...real, ...earlier, ...now }))).resolves.toEqual({ 'ipfs.html.value': 'QmNow' })
  })

  it('is nobody\'s once it has expired, and its holder\'s until then', async () => {
    const address = at(propertiesOf(tokenOf('dogofbitcoin', 'wif')))
    const ending = (seconds: number): Accounts => {
      const data = base64.decode((real[address] as { data: string }).data)
      new DataView(data.buffer).setBigUint64(8, BigInt(Math.floor(Date.now() / 1000) + seconds), true)
      return { ...real, [address]: { owner: PROGRAM, data: base64.encode(data) } }
    }
    await expect(readSolana(['dogofbitcoin', 'wif'])(asking(ending(-1)))).resolves.toBeNull()
    await expect(readSolana(['dogofbitcoin', 'wif'])(asking(ending(3600)))).resolves.toMatchObject({ 'ipfs.html.value': expect.any(String) })
  })

  it('reads a record by its length, and not what a longer value left behind', async () => {
    const at0 = at(recordOf(tokenOf('dogofbitcoin', 'wif'), 0n, 'ipfs.html.value'))
    await expect(readSolana(['dogofbitcoin', 'wif'])(asking({ ...real, [at0]: record('QmShort', 'left over') }))).resolves.toEqual({ 'ipfs.html.value': 'QmShort' })
  })

  it('is refused when an account is not of the program that should own it, or is cut short', async () => {
    const token = tokenOf('dogofbitcoin', 'wif')
    const [mint, properties, site] = [at(token), at(propertiesOf(token)), at(recordOf(token, 0n, 'ipfs.html.value'))]
    const other = '11111111111111111111111111111111'
    for (const address of [mint, properties, site]) {
      await expect(readSolana(['dogofbitcoin', 'wif'])(asking({ ...real, [address]: { ...real[address] as { owner: string, data: string }, owner: other } })), address).rejects.toThrow()
    }
    const cut = base64.decode((real[site] as { data: string }).data).slice(0, 20)
    await expect(readSolana(['dogofbitcoin', 'wif'])(asking({ ...real, [site]: { owner: PROGRAM, data: base64.encode(cut) } }))).rejects.toThrow('cut short')
    await expect(readSolana(['dogofbitcoin', 'wif'])(async () => ({ value: [null] }))).rejects.toThrow()
  })
})
