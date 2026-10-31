import { describe, expect, it } from 'vitest'
import { mnemonicToSeedSync } from '@scure/bip39'
import { wordlist as english } from '@scure/bip39/wordlists/english'
import { wordlist as japanese } from '@scure/bip39/wordlists/japanese'
import { bytesToHex } from '@noble/hashes/utils.js'
import table from '../key-vectors.json'
import { canonicalPhrase, entropyFromPhrase, mnemonicFromEntropy, newPhrase, seedFromPhrase } from '../mnemonic.js'
import type { VectorTable } from './vector-rows.js'

const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const LEGAL = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
const seedHex = (text: string, passphrase?: string): string | null => {
  const restored = seedFromPhrase(text, passphrase)
  return restored === null ? null : bytesToHex(restored.seed)
}

describe('one canonical form of a phrase', () => {
  const spellings: ReadonlyArray<readonly [string, string]> = [
    ['upper case', ABANDON.toUpperCase()],
    ['a capital letter', `A${ABANDON.slice(1)}`],
    ['extra spaces', `  ${ABANDON.replaceAll(' ', '   ')}  `],
    ['tabs and new lines', ABANDON.replaceAll(' ', '\t').replace('\t', '\n')],
    ['no-break spaces', ABANDON.replaceAll(' ', ' ')],
    ['ideographic spaces', ABANDON.replaceAll(' ', '　')],
    ['full-width letters', ABANDON.replace(/[a-z]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 0xfee0))]
  ]
  for (const [name, text] of spellings) {
    it(`reads ${name} as the same wallet`, () => {
      expect(canonicalPhrase(text)).toBe(ABANDON)
      expect(seedHex(text)).toBe(seedHex(ABANDON))
      expect(seedFromPhrase(text)?.phrase).toBe(ABANDON)
    })
  }

  it('reads composed and decomposed forms of a Japanese phrase as one', () => {
    const row = (table as unknown as VectorTable).phrases.find((candidate) => candidate.wordlist === 'japanese')
    if (row === undefined) throw new Error('no Japanese row')
    const canonical = canonicalPhrase(row.phrase, japanese)
    expect(canonical).not.toBeNull()
    expect(canonicalPhrase(row.phrase.normalize('NFC'), japanese)).toBe(canonical)
    expect(canonicalPhrase(row.phrase.normalize('NFKC'), japanese)).toBe(canonical)
    expect(canonical).toBe(row.phrase.normalize('NFKD'))
  })

  it('returns what the keystore seals: the canonical phrase, from which the same seed follows', () => {
    const restored = seedFromPhrase(`  ${ABANDON.toUpperCase()}\n`)
    expect(restored?.phrase).toBe(ABANDON)
    expect(seedHex(restored?.phrase ?? '')).toBe(bytesToHex(restored?.seed ?? new Uint8Array()))
  })
})

describe('a phrase that is not a phrase', () => {
  const bad = [...ABANDON.split(' ').slice(0, 11), 'above'].join(' ')

  it('is refused when one word is wrong though the count is right, which the library alone would seed', () => {
    expect(canonicalPhrase(bad)).toBeNull()
    expect(seedFromPhrase(bad)).toBeNull()
    expect(() => mnemonicToSeedSync(bad)).not.toThrow()
  })

  const refused: ReadonlyArray<readonly [string, unknown]> = [
    ['empty', ''],
    ['blank', ' \n\t '],
    ['a word outside the list', ABANDON.replace('about', 'aboot')],
    ['eleven words', ABANDON.split(' ').slice(1).join(' ')],
    ['thirteen words', `${ABANDON} abandon`],
    ['fourteen words', `${ABANDON} abandon abandon`],
    ['twenty-five words', `${Array(24).fill('abandon').join(' ')} about`],
    ['a zero-width space inside a word', ABANDON.replace('about', 'abo​ut')],
    ['a comma', ABANDON.replace(' about', ', about')],
    ['not text', 12],
    ['null', null],
    ['an array of words', ABANDON.split(' ')],
    ['a very long text', `${ABANDON} `.repeat(10000)]
  ]
  for (const [name, text] of refused) {
    it(`refuses ${name}`, () => {
      expect(canonicalPhrase(text as string)).toBeNull()
      expect(seedFromPhrase(text as string)).toBeNull()
    })
  }

  it('is refused against the wrong word list', () => {
    expect(canonicalPhrase(ABANDON, japanese)).toBeNull()
  })

  it('accepts the lengths BIP-39 defines', () => {
    for (const bytes of [16, 20, 24, 28, 32]) {
      const phrase = mnemonicFromEntropy(Uint8Array.from({ length: bytes }, (_, at) => at * 7))
      expect(phrase?.split(' ')).toHaveLength((bytes * 8 + bytes / 4) / 11)
      expect(canonicalPhrase(phrase ?? '')).toBe(phrase)
    }
  })
})

describe('the seed', () => {
  it('is 64 bytes, and the passphrase is part of it', () => {
    expect(seedFromPhrase(ABANDON)?.seed).toHaveLength(64)
    expect(seedHex(ABANDON)).toBe(seedHex(ABANDON, ''))
    expect(seedHex(ABANDON, 'TREZOR')).toBe('c55257c360c07c72029aebc1b53c05ed0362ada38ead3e3e9efa3708e53495531f09a6987599d18264c1e1c92f2cf141630c7a3c4ab7c81b2f001698e7463b04')
    expect(seedHex(ABANDON, 'TREZOR')).not.toBe(seedHex(ABANDON))
  })

  it('keeps the passphrase as typed apart from NFKD: case and spaces count', () => {
    expect(seedHex(ABANDON, 'trezor')).not.toBe(seedHex(ABANDON, 'TREZOR'))
    expect(seedHex(ABANDON, ' TREZOR')).not.toBe(seedHex(ABANDON, 'TREZOR'))
    expect(seedHex(ABANDON, 'TREZOR ')).not.toBe(seedHex(ABANDON, 'TREZOR'))
  })

  it('reads a composed and a decomposed passphrase as one', () => {
    expect(seedHex(ABANDON, 'é')).toBe(seedHex(ABANDON, 'é'))
    expect(seedHex(ABANDON, 'é')).not.toBe(seedHex(ABANDON, 'e'))
  })

  it('differs by phrase', () => {
    expect(seedHex(ABANDON)).not.toBe(seedHex(LEGAL))
  })
})

describe('a new phrase', () => {
  const fixed = (byte: number) => (length: number): Uint8Array => new Uint8Array(length).fill(byte)

  it('is twelve words for 128 bits of entropy and twenty-four for 256', () => {
    expect(newPhrase(128).split(' ')).toHaveLength(12)
    expect(newPhrase(256).split(' ')).toHaveLength(24)
    expect(canonicalPhrase(newPhrase(128))).not.toBeNull()
    expect(canonicalPhrase(newPhrase(256))).not.toBeNull()
  })

  it('is twelve words when no size is named', () => {
    expect(newPhrase().split(' ')).toHaveLength(12)
  })

  it('is the published phrase of the entropy it is given', () => {
    expect(newPhrase(128, fixed(0x7f))).toBe(LEGAL)
    expect(newPhrase(128, fixed(0))).toBe(ABANDON)
  })

  it('differs each time', () => {
    expect(newPhrase(256)).not.toBe(newPhrase(256))
  })

  it('refuses a size that is not 128 or 256', () => {
    for (const bits of [0, 64, 127, 129, 160, 192, 224, 512, Number.NaN]) expect(() => newPhrase(bits as 128, fixed(1)), String(bits)).toThrow(RangeError)
  })

  it('refuses a random source that gives the wrong amount', () => {
    expect(() => newPhrase(128, () => new Uint8Array(15))).toThrow(RangeError)
    expect(() => newPhrase(256, () => new Uint8Array(33))).toThrow(RangeError)
  })

  it('zeroes the entropy it was given once the phrase is made', () => {
    let kept = new Uint8Array(0)
    newPhrase(128, (length) => { kept = new Uint8Array(length).fill(9); return kept })
    expect(kept).toEqual(new Uint8Array(16))
  })

  it('is refused by an entropy of a size BIP-39 does not define', () => {
    expect(mnemonicFromEntropy(new Uint8Array(15))).toBeNull()
    expect(mnemonicFromEntropy(new Uint8Array(0))).toBeNull()
    expect(mnemonicFromEntropy(new Uint8Array(36))).toBeNull()
    expect(mnemonicFromEntropy(new Uint8Array(16), english)).toBe(ABANDON)
  })
})

describe('the entropy of a phrase', () => {
  it('gives the phrase back through mnemonicFromEntropy, for every size BIP-39 defines', () => {
    for (const bytes of [16, 20, 24, 28, 32]) {
      const phrase = mnemonicFromEntropy(Uint8Array.from({ length: bytes }, (_, at) => at * 11 + 3))
      const entropy = entropyFromPhrase(phrase ?? '')
      expect(entropy).toHaveLength(bytes)
      expect(mnemonicFromEntropy(entropy ?? new Uint8Array(0))).toBe(phrase)
    }
  })

  it('is read from the canonical form, and refused for text that is not a phrase', () => {
    expect(bytesToHex(entropyFromPhrase(ABANDON.toUpperCase()) ?? new Uint8Array(1))).toBe('00000000000000000000000000000000')
    expect(entropyFromPhrase(ABANDON.replace('about', 'abandon'))).toBeNull()
    expect(entropyFromPhrase('')).toBeNull()
  })
})
