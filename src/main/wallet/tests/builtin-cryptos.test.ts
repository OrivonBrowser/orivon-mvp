import { describe, expect, it } from 'vitest'
import { COIN_CODES } from '../../../standards/coins/index.js'
import { builtinCryptoFor } from '../builtin-cryptos.js'

describe('the browser\'s second opinion on an address', () => {
  it('holds a spelling for every coin that has a coin file, and for no other', () => {
    for (const code of COIN_CODES) expect(builtinCryptoFor(code), code).toBeDefined()
    expect(builtinCryptoFor('XMR_0_1')).toBeUndefined()
  })

  it('spells a Bitcoin address from a key and a format, with no chain read', async () => {
    const key = Uint8Array.from(Buffer.from('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', 'hex'))
    const spelled = await builtinCryptoFor('BTC_0_1')?.addressFromKey(key, { path: 'm/84\'/0\'/0\'/0/0', format: 'p2wpkh' })
    expect(spelled).toBe('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')
  })
})
