import { hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import { derivePublicKey } from '../../keys/hd.js'
import { seedFromPhrase } from '../../keys/mnemonic.js'
import { decodeAddress, dustLimit, encodeAddress, inputVBytes, networkAccepts, outputVBytes, scriptKind, scriptOfKey, xOnlyOf } from '../btc-address.js'
import { vectors } from './vector-rows.js'

const bytes = (text: string): Uint8Array => hex.decode(text)

describe('published addresses', () => {
  for (const row of vectors.addresses) {
    it(`${row.source}: the key at ${row.path} pays to ${row.address}`, () => {
      const seed = seedFromPhrase(row.phrase)?.seed
      const publicKey = seed === undefined ? null : derivePublicKey(seed, row.path)
      expect(publicKey).not.toBeNull()
      if (publicKey === null) return
      const script = scriptOfKey(publicKey, row.format)
      expect(script).not.toBeNull()
      if (script === null) return
      expect(encodeAddress(script, 'mainnet')).toBe(row.address)
      expect(hex.encode(decodeAddress(row.address)?.script ?? new Uint8Array())).toBe(hex.encode(script))
      if (row.publicKey !== undefined) expect(hex.encode(publicKey)).toBe(row.publicKey)
      if (row.internalKey !== undefined) expect(hex.encode(xOnlyOf(publicKey) ?? new Uint8Array())).toBe(row.internalKey)
      if (row.scriptPubKey !== undefined) expect(hex.encode(script)).toBe(row.scriptPubKey)
    })
  }

  it('covers both receiving and change paths of both formats', () => {
    expect(vectors.addresses.filter((row) => row.format === 'p2wpkh')).toHaveLength(3)
    expect(vectors.addresses.filter((row) => row.format === 'p2tr')).toHaveLength(3)
    expect(vectors.addresses.some((row) => row.path.includes('/1/'))).toBe(true)
  })
})

describe('the address codec on the published vectors', () => {
  for (const row of vectors.codec.valid) {
    const script = bytes(row.scriptPubKey)
    const supported = scriptKind(script) === 'p2wpkh' || scriptKind(script) === 'p2wsh' || scriptKind(script) === 'p2tr'
    it(`${supported ? 'reads' : 'declines'} ${row.address}`, () => {
      const decoded = decodeAddress(row.address)
      if (supported) expect(hex.encode(decoded?.script ?? new Uint8Array())).toBe(row.scriptPubKey)
      else expect(decoded).toBeNull()
    })
    if (supported) {
      it(`writes ${row.address} back in lower case`, () => {
        const network = decodeAddress(row.address)?.network ?? 'mainnet'
        expect(encodeAddress(script, network)).toBe(row.address.toLowerCase())
      })
    }
  }

  for (const row of vectors.codec.invalid) {
    it(`refuses ${row.address.slice(0, 48)} (${row.reason})`, () => {
      expect(decodeAddress(row.address)).toBeNull()
    })
  }

  it('covers every published valid and invalid row it was taken from', () => {
    expect(vectors.codec.valid).toHaveLength(8)
    expect(vectors.codec.invalid).toHaveLength(23)
  })
})

describe('base58 addresses', () => {
  const P2PKH = '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2'
  const P2PKH_SCRIPT = '76a91477bff20c60e522dfaa3350c39b030a5d004e839a88ac'
  const P2SH = '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy'
  const P2SH_SCRIPT = 'a914b472a266d0bd89c13706a4132ccfb16f7c3b9fcb87'

  it('reads and writes the pay-to-key-hash and pay-to-script-hash forms', () => {
    expect(hex.encode(decodeAddress(P2PKH)?.script ?? new Uint8Array())).toBe(P2PKH_SCRIPT)
    expect(hex.encode(decodeAddress(P2SH)?.script ?? new Uint8Array())).toBe(P2SH_SCRIPT)
    expect(encodeAddress(bytes(P2PKH_SCRIPT), 'mainnet')).toBe(P2PKH)
    expect(encodeAddress(bytes(P2SH_SCRIPT), 'mainnet')).toBe(P2SH)
    expect(decodeAddress(P2PKH)).toMatchObject({ network: 'mainnet', legacy: true })
  })

  it('refuses a checksum that does not hold and a version that is neither network', () => {
    expect(decodeAddress(`${P2PKH.slice(0, -1)}3`)).toBeNull()
    expect(decodeAddress('1111111111111111111114oLvT2')).not.toBeNull()
    expect(decodeAddress('3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLz')).toBeNull()
  })
})

describe('what the codec never accepts', () => {
  it.each([undefined, null, 5, {}, '', ' ', 'bc1', 'x'.repeat(91)])('returns null for %j', (input) => {
    expect(decodeAddress(input)).toBeNull()
  })

  it('knows the three networks by their prefixes and keeps them apart', () => {
    const script = bytes('0014751e76e8199196d454941c45d1b3a323f1433bd6')
    expect(encodeAddress(script, 'mainnet')).toBe('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')
    expect(encodeAddress(script, 'testnet')).toBe('tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx')
    expect(encodeAddress(script, 'regtest')).toMatch(/^bcrt1q/)
    expect(decodeAddress(encodeAddress(script, 'regtest') ?? '')?.network).toBe('regtest')
    expect(encodeAddress(bytes('6a'), 'mainnet')).toBeNull()
  })

  it('accepts an address of the wallet network, and of the other test network only in base58', () => {
    const regtest = decodeAddress('bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080')
    const testnet = decodeAddress('tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx')
    const legacyTestnet = decodeAddress('mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn')
    if (regtest === null || testnet === null || legacyTestnet === null) throw new Error('fixtures must decode')
    expect(networkAccepts('regtest', regtest)).toBe(true)
    expect(networkAccepts('mainnet', regtest)).toBe(false)
    expect(networkAccepts('regtest', testnet)).toBe(false)
    expect(networkAccepts('regtest', legacyTestnet)).toBe(true)
    expect(networkAccepts('mainnet', legacyTestnet)).toBe(false)
  })

  it('refuses a key that does not fit the shape asked for', () => {
    expect(scriptOfKey(new Uint8Array(32).fill(2), 'p2wpkh')).toBeNull()
    expect(scriptOfKey(new Uint8Array(33).fill(9), 'p2wpkh')).toBeNull()
    expect(scriptOfKey(new Uint8Array(20), 'p2tr')).toBeNull()
    expect(scriptOfKey(new Uint8Array(32), 'p2tr')).toBeNull()
    expect(xOnlyOf(new Uint8Array(31))).toBeNull()
  })
})

describe('sizes and dust', () => {
  it('uses the limits Bitcoin Core relays at, by output shape', () => {
    expect(dustLimit(bytes('0014751e76e8199196d454941c45d1b3a323f1433bd6'))).toBe(294)
    expect(dustLimit(bytes(`5120${'11'.repeat(32)}`))).toBe(330)
    expect(dustLimit(bytes(`0020${'11'.repeat(32)}`))).toBe(330)
    expect(dustLimit(bytes('a914b472a266d0bd89c13706a4132ccfb16f7c3b9fcb87'))).toBe(540)
    expect(dustLimit(bytes('76a91477bff20c60e522dfaa3350c39b030a5d004e839a88ac'))).toBe(546)
    expect(dustLimit(bytes('6a0568656c6c6f'))).toBe(0)
  })

  it('sizes an output and an input by the shape', () => {
    expect(outputVBytes(bytes('0014751e76e8199196d454941c45d1b3a323f1433bd6'))).toBe(31)
    expect(outputVBytes(bytes(`5120${'11'.repeat(32)}`))).toBe(43)
    expect(inputVBytes('p2wpkh')).toBe(68)
    expect(inputVBytes('p2tr')).toBe(58)
    expect(inputVBytes('p2pkh')).toBe(148)
  })
})
