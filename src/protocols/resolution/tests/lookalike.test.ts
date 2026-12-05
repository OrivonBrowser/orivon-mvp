import { describe, expect, it } from 'vitest'
import { asciiLookalikeFold, lookalikeKey } from '../lookalike.js'
import { isBuiltinSourceName } from '../records.js'

/** Pairs a font draws alike in plain ASCII: each is one name to a person at a glance. */
const ALIKE: ReadonlyArray<readonly [string, string]> = [
  ['Orlvon', 'Orivon'],
  ['ORIVON', 'Orlvon'],
  ['Or1von', 'Orivon'],
  ['N0str', 'Nostr'],
  ['Bitc0in', 'Bitcoin'],
  ['rnoney', 'money'],
  ['Wallet', 'Vvallet'],
  ['B1tcoin', 'Bltcoin']
]

describe('lookalikeKey', () => {
  it.each(ALIKE)('reads %j and %j as one name', (first, second) => {
    expect(lookalikeKey(first)).toBe(lookalikeKey(second))
  })

  it('reads the letters of another script as Unicode\'s table does, and the ASCII pairs after it', () => {
    expect(lookalikeKey('N0str')).toBe(lookalikeKey('N\u043estr'))
    expect(lookalikeKey('\u041erlvon')).toBe(lookalikeKey('Orivon'))
  })

  it.each([['Bitcoin Price Feed', 'Bitcoin'], ['Nostr Relay Picker', 'Nostr'], ['Orivon Wallet', 'Orivon'], ['Lens', 'ens'], ['Bitcoins', 'Bitcoin']])('keeps %j apart from %j: a name that only contains another is nobody\'s lookalike', (longer, shorter) => {
    expect(lookalikeKey(longer)).not.toBe(lookalikeKey(shorter))
  })
})

describe('asciiLookalikeFold', () => {
  it('reads each row of its table as the one it stands for, and what it has read again as itself', () => {
    expect(asciiLookalikeFold('orivon')).toBe('orlvon')
    expect(asciiLookalikeFold('n0str')).toBe('nostr')
    expect(asciiLookalikeFold('rnm')).toBe('mm')
    expect(asciiLookalikeFold('vvv')).toBe('wv')
    for (const key of ['orlvon', 'nostr', 'mm', 'wv', 'rrnn']) expect(asciiLookalikeFold(asciiLookalikeFold(key)), key).toBe(asciiLookalikeFold(key))
  })
})

describe('a name that reads as one of the browser\'s own sources', () => {
  it.each(['Orlvon', 'ORIVON', 'Or1von', 'Orivon', '\u041erivon'])('is read as one: %j', (name) => {
    expect(isBuiltinSourceName(name)).toBe(true)
  })

  it.each(['Orivon Price Feed', 'Orlvon Pro', 'Lens', 'Heliosphere'])('is not when it only contains one: %j', (name) => {
    expect(isBuiltinSourceName(name)).toBe(false)
  })
})
