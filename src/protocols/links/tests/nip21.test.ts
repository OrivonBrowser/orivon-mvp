import { describe, expect, it } from 'vitest'
import { parseNostrUri } from '../nip21.js'
import { asciiBytes, bech32Of, hexBytes, nip19, tlv, wordsOf } from './encode.js'

// The two public keys NIP-19 publishes with their npub strings.
const PUBKEY_A = '7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e'
const NPUB_A = 'npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg'
const PUBKEY_B = '3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d'
const NPUB_B = 'npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6'
const EVENT_ID = 'aa'.repeat(32)
const RELAY = 'wss://relay.example/path'

const special = (hex: string): number[] => tlv(0, hexBytes(hex))
const relay = (url: string): number[] => tlv(1, asciiBytes(url))
const author = (hex: string): number[] => tlv(2, hexBytes(hex))
const kind = (n: number): number[] => tlv(3, [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])

const NPROFILE = nip19('nprofile', [...special(PUBKEY_B), ...relay(RELAY), ...relay('wss://two.example')])
const NEVENT = nip19('nevent', [...special(EVENT_ID), ...relay(RELAY), ...author(PUBKEY_A), ...kind(1)])
const NADDR = nip19('naddr', [...tlv(0, asciiBytes('my-article')), ...relay(RELAY), ...author(PUBKEY_A), ...kind(30023)])

describe('parseNostrUri: what it accepts', () => {
  it('reads an npub from NIP-19', () => {
    expect(parseNostrUri(`nostr:${NPUB_A}`)).toEqual({ ok: true, value: { kind: 'npub', data: { pubkey: PUBKEY_A } } })
    expect(parseNostrUri(`nostr:${NPUB_B}`)).toEqual({ ok: true, value: { kind: 'npub', data: { pubkey: PUBKEY_B } } })
  })

  it('reads a note', () => {
    expect(parseNostrUri(`nostr:${nip19('note', hexBytes(EVENT_ID))}`)).toEqual({ ok: true, value: { kind: 'note', data: { id: EVENT_ID } } })
  })

  it('reads an nprofile with its relays', () => {
    expect(parseNostrUri(`nostr:${NPROFILE}`)).toEqual({ ok: true, value: { kind: 'nprofile', data: { pubkey: PUBKEY_B, relays: [RELAY, 'wss://two.example'] } } })
    expect(parseNostrUri(`nostr:${nip19('nprofile', special(PUBKEY_B))}`)).toMatchObject({ ok: true, value: { data: { relays: [] } } })
  })

  it('reads an nevent with and without its optional entries', () => {
    expect(parseNostrUri(`nostr:${NEVENT}`)).toEqual({ ok: true, value: { kind: 'nevent', data: { id: EVENT_ID, relays: [RELAY], author: PUBKEY_A, eventKind: 1 } } })
    expect(parseNostrUri(`nostr:${nip19('nevent', special(EVENT_ID))}`)).toEqual({ ok: true, value: { kind: 'nevent', data: { id: EVENT_ID, relays: [] } } })
  })

  it('reads an naddr, whose identifier may be empty and whose kind may be large', () => {
    expect(parseNostrUri(`nostr:${NADDR}`)).toEqual({ ok: true, value: { kind: 'naddr', data: { identifier: 'my-article', pubkey: PUBKEY_A, eventKind: 30023, relays: [RELAY] } } })
    const empty = nip19('naddr', [...tlv(0, []), ...author(PUBKEY_A), ...kind(0xffffffff)])
    expect(parseNostrUri(`nostr:${empty}`)).toMatchObject({ ok: true, value: { data: { identifier: '', eventKind: 4294967295 } } })
  })

  it('is case-insensitive in the scheme and reads an all-upper-case identifier', () => {
    expect(parseNostrUri(`NOSTR:${NPUB_A}`).ok).toBe(true)
    expect(parseNostrUri(`nostr:${NPUB_A.toUpperCase()}`)).toMatchObject({ ok: true, value: { data: { pubkey: PUBKEY_A } } })
  })

  it('reads an nprofile that also carries an author or a kind entry, as NIP-19 defines those for other kinds', () => {
    expect(parseNostrUri(`nostr:${nip19('nprofile', [...special(PUBKEY_A), ...author(PUBKEY_B)])}`)).toMatchObject({ ok: true, value: { kind: 'nprofile', data: { pubkey: PUBKEY_A } } })
    expect(parseNostrUri(`nostr:${nip19('nprofile', [...special(PUBKEY_A), ...kind(1), ...tlv(3, [1])])}`).ok).toBe(true)
  })

  it('ignores an entry type it does not know, as NIP-19 asks', () => {
    expect(parseNostrUri(`nostr:${nip19('nprofile', [...special(PUBKEY_B), ...tlv(9, [1, 2, 3])])}`).ok).toBe(true)
  })
})

describe('parseNostrUri: what it refuses', () => {
  const NSEC = nip19('nsec', hexBytes(PUBKEY_A))
  const flip = (text: string, at: number): string => text.slice(0, at) + (text[at] === 'q' ? 'p' : 'q') + text.slice(at + 1)
  const BECH32M_NPUB = bech32Of('npub', wordsOf(hexBytes(PUBKEY_A)), 'bech32m')
  const NO_PADDING_ZERO = bech32Of('npub', [...wordsOf(hexBytes(PUBKEY_A)).slice(0, -1), 31])
  const tlvOnly = (hrp: string, ...parts: number[][]): string => `nostr:${nip19(hrp, parts.flat())}`

  const table: Array<[string, string]> = [
    ['an empty string', ''],
    ['no scheme', NPUB_A],
    ['another scheme', `web+nostr:${NPUB_A}`],
    ['no identifier', 'nostr:'],
    ['a private key', `nostr:${NSEC}`],
    ['a private key in capitals', `nostr:${NSEC.toUpperCase()}`],
    ['a retired nrelay', `nostr:${nip19('nrelay', asciiBytes('wss://r.example'))}`],
    ['a made-up prefix', `nostr:${nip19('nfoo', hexBytes(PUBKEY_A))}`],
    ['a hex public key', `nostr:${PUBKEY_A}`],
    ['a bech32m checksum', `nostr:${BECH32M_NPUB}`],
    ['non-zero padding bits', `nostr:${NO_PADDING_ZERO}`],
    ['a checksum off by one character', `nostr:${flip(NPUB_A, 30)}`],
    ['a mixed-case identifier', `nostr:${NPUB_A.slice(0, 20).toUpperCase()}${NPUB_A.slice(20)}`],
    ['a path after the identifier', `nostr:${NPUB_A}/`],
    ['a query after the identifier', `nostr:${NPUB_A}?relay=wss://r.example`],
    ['a fragment', `nostr:${NPUB_A}#x`],
    ['whitespace around', ` nostr:${NPUB_A}`],
    ['a newline after', `nostr:${NPUB_A}\n`],
    ['a double slash', `nostr://${NPUB_A}`],
    ['an npub of 31 bytes', `nostr:${nip19('npub', hexBytes(PUBKEY_A).slice(1))}`],
    ['an npub of 33 bytes', `nostr:${nip19('npub', [...hexBytes(PUBKEY_A), 0])}`],
    ['a note of 33 bytes', `nostr:${nip19('note', [...hexBytes(EVENT_ID), 0])}`],
    ['an nprofile with no special entry', tlvOnly('nprofile', relay(RELAY))],
    ['an nprofile with two special entries', tlvOnly('nprofile', special(PUBKEY_A), special(PUBKEY_B))],
    ['an nprofile whose key is 31 bytes', tlvOnly('nprofile', tlv(0, hexBytes(PUBKEY_A).slice(1)))],
    ['an entry cut short', `nostr:${nip19('nprofile', [...special(PUBKEY_A), 1, 9, 65])}`],
    ['a length byte with no value', `nostr:${nip19('nprofile', [...special(PUBKEY_A), 1])}`],
    ['a relay that is a web address', tlvOnly('nprofile', special(PUBKEY_A), relay('https://relay.example'))],
    ['a relay with credentials', tlvOnly('nprofile', special(PUBKEY_A), relay('wss://user:pass@relay.example'))],
    ['a relay that is not a URL', tlvOnly('nprofile', special(PUBKEY_A), relay('relay.example'))],
    ['a relay with a space', tlvOnly('nprofile', special(PUBKEY_A), relay('wss://relay example'))],
    ['a relay with a fragment', tlvOnly('nprofile', special(PUBKEY_A), relay('wss://relay.example/#a'))],
    ['a relay with a non-ASCII byte', tlvOnly('nprofile', special(PUBKEY_A), tlv(1, [0x77, 0xc3, 0xa9]))],
    ['an nprofile naming 33 relays', tlvOnly('nprofile', special(PUBKEY_A), ...Array.from({ length: 33 }, (_, i) => relay(`wss://r${i}.example`)))],
    ['an nevent with a 16-byte id', tlvOnly('nevent', tlv(0, hexBytes(EVENT_ID).slice(16)))],
    ['an nevent with two authors', tlvOnly('nevent', special(EVENT_ID), author(PUBKEY_A), author(PUBKEY_B))],
    ['an nevent with a 3-byte kind', tlvOnly('nevent', special(EVENT_ID), tlv(3, [0, 0, 1]))],
    ['an nevent with a 5-byte kind', tlvOnly('nevent', special(EVENT_ID), tlv(3, [0, 0, 0, 0, 1]))],
    ['an nevent with a short author', tlvOnly('nevent', special(EVENT_ID), tlv(2, hexBytes(PUBKEY_A).slice(1)))],
    ['an naddr with no author', tlvOnly('naddr', tlv(0, asciiBytes('a')), kind(30023))],
    ['an naddr with no kind', tlvOnly('naddr', tlv(0, asciiBytes('a')), author(PUBKEY_A))],
    ['an naddr with no identifier', tlvOnly('naddr', author(PUBKEY_A), kind(30023))],
    ['an naddr with two identifiers', tlvOnly('naddr', tlv(0, asciiBytes('a')), tlv(0, asciiBytes('b')), author(PUBKEY_A), kind(30023))],
    ['an naddr whose identifier is not UTF-8', tlvOnly('naddr', tlv(0, [0xff, 0xfe]), author(PUBKEY_A), kind(30023))],
    ['a link of 4097 characters', `nostr:${NPUB_A}${'q'.repeat(4097)}`]
  ]

  it.each(table)('refuses %s', (_name, uri) => {
    expect(parseNostrUri(uri).ok, uri).toBe(false)
  })

  it('says why a private key is refused', () => {
    expect(parseNostrUri(`nostr:${NSEC}`)).toEqual({ ok: false, reason: 'a private key' })
  })
})

describe('parseNostrUri: fuzzed', () => {
  function* random (seed: number): Generator<number> {
    let state = seed
    for (;;) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      yield state
    }
  }
  const SEEDS = [`nostr:${NPUB_A}`, `nostr:${NPROFILE}`, `nostr:${NEVENT}`, `nostr:${NADDR}`]
  const ALPHABET = '?&=%:#/ \n\u0000é01aZ.-+1'

  it('never throws, whatever it is given', () => {
    const numbers = random(11)
    for (let round = 0; round < 3000; round++) {
      const base = SEEDS[round % SEEDS.length]!
      const at = numbers.next().value % base.length
      const mutation = numbers.next().value % 3
      const char = ALPHABET[numbers.next().value % ALPHABET.length]!
      const mutated = mutation === 0 ? base.slice(0, at) + char + base.slice(at + 1) : mutation === 1 ? base.slice(0, at) + char + base.slice(at) : base.slice(0, at) + base.slice(at + 1)
      expect(() => parseNostrUri(mutated), mutated).not.toThrow()
    }
  })

  it('refuses every single-character change in an identifier, because the checksum catches it', () => {
    for (const seed of SEEDS) {
      const separator = seed.indexOf('1', 'nostr:'.length)
      for (let at = separator + 1; at < seed.length; at++) {
        for (const char of 'qpzry9x8gf2tvdw0s3jn54khce6mua7l') {
          if (char === seed[at]) continue
          const mutated = seed.slice(0, at) + char + seed.slice(at + 1)
          expect(parseNostrUri(mutated).ok, mutated).toBe(false)
        }
      }
    }
  })

  it('refuses every truncation of an identifier', () => {
    for (const seed of SEEDS) {
      for (let end = 0; end < seed.length; end++) expect(parseNostrUri(seed.slice(0, end)).ok, seed.slice(0, end)).toBe(false)
    }
  })
})
