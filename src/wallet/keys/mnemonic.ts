// A recovery phrase in its one canonical form, and the seed that follows from it.
import { entropyToMnemonic, mnemonicToEntropy, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39'
import { wordlist as english } from '@scure/bip39/wordlists/english'

export type Wordlist = readonly string[]

/** The sizes a new phrase is made at: twelve and twenty-four words. Import accepts every size BIP-39 defines. */
export type EntropyBits = 128 | 256

export interface PhraseSeed {
  /** The canonical phrase, which is what the keystore seals. */
  readonly phrase: string
  /** 64 bytes. The caller zeroes it when done. */
  readonly seed: Uint8Array
}

const MAX_PHRASE_TEXT = 1024
const ENTROPY_BYTES = [16, 20, 24, 28, 32]

function randomBytes (length: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(length))
}

/**
 * The phrase in NFKD, lower case, trimmed and joined by single spaces, or null unless every word is in `wordlist` and
 * the checksum holds. Everything that validates, seeds or is stored goes through this one form: `mnemonicToSeedSync`
 * alone checks only the word count, so a phrase with one wrong word seeds a wallet nobody can reach again.
 */
export function canonicalPhrase (text: string, wordlist: Wordlist = english): string | null {
  if (typeof text !== 'string' || text.length > MAX_PHRASE_TEXT) return null
  const canonical = text.normalize('NFKD').toLowerCase().trim().split(/\s+/).join(' ')
  return validateMnemonic(canonical, wordlist as string[]) ? canonical : null
}

/** The canonical phrase of an entropy of 16, 20, 24, 28 or 32 bytes; null for any other length. */
export function mnemonicFromEntropy (entropy: Uint8Array, wordlist: Wordlist = english): string | null {
  if (!(entropy instanceof Uint8Array) || !ENTROPY_BYTES.includes(entropy.length)) return null
  return canonicalPhrase(entropyToMnemonic(entropy, wordlist as string[]), wordlist)
}

/** The entropy of a canonical phrase, 16 to 32 bytes the caller zeroes; null when `text` is not a phrase. `mnemonicFromEntropy` gives the phrase back. */
export function entropyFromPhrase (text: string, wordlist: Wordlist = english): Uint8Array | null {
  const phrase = canonicalPhrase(text, wordlist)
  return phrase === null ? null : mnemonicToEntropy(phrase, wordlist as string[])
}

/** A new phrase from `random` (the platform's by default), whose bytes are zeroed once the words are made. */
export function newPhrase (bits: EntropyBits = 128, random: (length: number) => Uint8Array = randomBytes): string {
  if (bits !== 128 && bits !== 256) throw new RangeError('a new phrase is 128 or 256 bits')
  const entropy = random(bits / 8)
  try {
    if (entropy.length !== bits / 8) throw new RangeError(`expected ${String(bits / 8)} random bytes, got ${String(entropy.length)}`)
    const phrase = mnemonicFromEntropy(entropy)
    if (phrase === null) throw new RangeError('the entropy gives no phrase')
    return phrase
  } finally {
    entropy.fill(0)
  }
}

/**
 * The canonical phrase of `text` and its seed with `passphrase`, or null when `text` is not a phrase. The passphrase is
 * kept as typed apart from NFKD: its case and spaces count.
 */
export function seedFromPhrase (text: string, passphrase: string = '', wordlist: Wordlist = english): PhraseSeed | null {
  const phrase = canonicalPhrase(text, wordlist)
  if (phrase === null || typeof passphrase !== 'string') return null
  return { phrase, seed: mnemonicToSeedSync(phrase, passphrase) }
}
