import { describe, expect, it } from 'vitest'
import { siteCoinRequestRefusal } from '../site-coin-request.js'

const OWN = "m/44'/9999'/0'/0/0"

/** A request of 32 bytes under the scheme its digest type is signed with, so that a case changes only what it names. */
const refusal = (request: { payloadType: string, path: string, scheme?: string, payload?: Uint8Array }): string | undefined =>
  siteCoinRequestRefusal({ scheme: request.payloadType === 'digest-schnorr' ? 'secp256k1-schnorr' : 'secp256k1-ecdsa', payload: new Uint8Array(32), ...request })

describe('what a coin a site defined may ask an Account to sign', () => {
  it('lets a digest be signed at a path no coin of Orivon\'s uses', () => {
    expect(refusal({ payloadType: 'digest-ecdsa', path: OWN })).toBeUndefined()
    expect(refusal({ payloadType: 'digest-schnorr', path: "m/44'/9999'/7'/1/3" })).toBeUndefined()
  })

  it.each([
    ['eth-transaction'],
    ['eth-personal-message'],
    ['eth-typed-data'],
    ['btc-psbt'],
    ['btc-bip322'],
    ['btc-bip137'],
    ['nostr-event']
  ])('refuses %s, which only the coin\'s own Crypto in Orivon builds', (payloadType) => {
    const words = refusal({ payloadType, path: OWN })
    expect(words).toContain(payloadType)
    expect(words).toMatch(/^A coin a site defines cannot/)
  })

  it.each([
    ['31 bytes', { payload: new Uint8Array(31) }],
    ['33 bytes', { payload: new Uint8Array(33) }]
  ])('refuses a digest of %s, which no Account can be held to', (_name, change) => {
    for (const payloadType of ['digest-ecdsa', 'digest-schnorr']) expect(refusal({ payloadType, path: OWN, ...change })).toMatch(/^A coin a site defines cannot.*32 bytes/)
  })

  it('refuses a digest type under a scheme that does not sign it', () => {
    expect(refusal({ payloadType: 'digest-ecdsa', path: OWN, scheme: 'secp256k1-schnorr' })).toMatch(/^A coin a site defines cannot.*secp256k1-ecdsa/)
    expect(refusal({ payloadType: 'digest-schnorr', path: OWN, scheme: 'secp256k1-ecdsa' })).toMatch(/^A coin a site defines cannot.*secp256k1-schnorr/)
    expect(refusal({ payloadType: 'digest-ecdsa', path: OWN, scheme: 'ed25519' })).toMatch(/^A coin a site defines cannot/)
  })

  it('refuses a digest type the browser does not check the answer of', () => {
    expect(refusal({ payloadType: 'digest-bls', path: OWN })).toMatch(/digest-bls/)
  })

  it('refuses a payload type Orivon has no handler for', () => {
    expect(refusal({ payloadType: 'made-up', path: OWN })).toMatch(/made-up/)
  })

  it('refuses the digest of an official address, so the transaction hash of the main address cannot be signed as a digest', () => {
    const words = refusal({ payloadType: 'digest-ecdsa', path: "m/44'/60'/0'/0/0" })
    expect(words).toContain("m/44'/60'/0'/0/0")
  })

  it.each([
    ["m/44'/60'/0'/0/0", 'MetaMask'],
    ["m/44'/60'/0'/0/41", 'MetaMask'],
    ["m/44'/60'/3'/0/0", 'Ledger Live'],
    ["m/44'/60'/0'/9", 'legacy'],
    ["m/84'/0'/0'/0/5", 'BIP-84'],
    ["m/84'/1'/0'/0/0", 'BIP-84 testnet'],
    ["m/84'/0'/0'/2/1", 'swap refunds'],
    ["m/86'/0'/0'/0/2", 'BIP-86'],
    ["m/44'/0'/0'/0/0", 'BIP-44, the legacy addresses'],
    ["m/44'/0'/0'/1/7", 'BIP-44 change'],
    ["m/44'/1'/0'/0/0", 'BIP-44 testnet'],
    ["m/49'/0'/0'/0/0", 'BIP-49, the wrapped segwit addresses'],
    ["m/49'/0'/4'/1/2", 'BIP-49 change'],
    ["m/49'/1'/0'/0/0", 'BIP-49 testnet'],
    ["m/44'/1237'/0'/0/0", 'NIP-06'],
    ["m/44'/1237'/12'/0/0", 'NIP-06']
  ])('refuses %s (%s) with any digest type', (path) => {
    expect(refusal({ payloadType: 'digest-ecdsa', path })).toContain(path)
    expect(refusal({ payloadType: 'digest-schnorr', path })).toContain(path)
  })

  it('says in words that a legacy Bitcoin key belongs to a coin Orivon supports itself, so a site\'s coin cannot have a sighash of a legacy input signed there', () => {
    for (const path of ["m/44'/0'/0'/0/0", "m/49'/1'/0'/0/0"]) {
      expect(refusal({ payloadType: 'digest-ecdsa', path })).toBe(`A coin a site defines cannot sign at ${path}: that key belongs to a coin Orivon supports itself.`)
    }
  })

  it('lets a coin of another chain keep its own BIP-44 and BIP-49 keys, which Bitcoin\'s reserved accounts do not reach', () => {
    for (const path of ["m/44'/2'/0'/0/0", "m/44'/145'/0'/0/0", "m/49'/2'/0'/0/0", "m/49'/60'/0'/0/0"]) {
      expect(refusal({ payloadType: 'digest-ecdsa', path }), path).toBeUndefined()
    }
  })

  it('refuses a path that is not a path, and the root', () => {
    for (const path of ['', 'm', 'x/1', "m/44'/60'/0'/0/0/", "m/4294967296", 'm/1/{*}']) {
      expect(refusal({ payloadType: 'digest-ecdsa', path })).toBeDefined()
    }
  })
})
