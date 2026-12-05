// The sheet of a Nostr signature says what it said when the browser's own Crypto read the event: the wallet package's Crypto writes its facts from the same decoder, split the way the sheet split the
// decoder's line, so the same words reach the person, now quoted as an installed Crypto's. Each event here is read both ways and the two must agree word for word.
import { describe, expect, it } from 'vitest'
import { nostrFacts } from '../../../packages/wallet/nostr/facts.js'
import { decodeNostr } from '../../../wallet/nostr/nostr-decoder.js'
import { NOSTR_SPELLING } from '../../../wallet/nostr/nostr-code.js'
import { encodeNostrEvent, NOSTR_EVENT } from '../../../wallet/sign-payloads/nostr.js'
import type { NostrEventFields } from '../../../wallet/sign-payloads/nostr.js'
import { factsFromLine } from '../confirm-facts.js'
import { nostrPackageCrypto } from './nostr-package-support.js'

const event = (kind: number, content: string, tags: string[][] = []): NostrEventFields => ({ created_at: 1_700_000_000, kind, tags, content })
const RELAY = 'wss://relay.example.org'
const blank = (point: number): string => String.fromCodePoint(point).repeat(3000)

const EVENTS: ReadonlyArray<[string, NostrEventFields]> = [
  ['a note', event(1, 'hello nostr')],
  ['an empty note', event(1, '')],
  ['a profile update', event(0, '{"name":"someone"}')],
  ['a follow list with many tags', event(3, '', Array.from({ length: 30 }, (_, at) => ['p', `${String(at).padStart(64, '0')}`]))],
  ['a relay login', event(22_242, '', [['relay', RELAY], ['challenge', 'abc']])],
  ['an http login', event(27_235, '', [['u', 'https://shop.example.org/pay'], ['method', 'POST']])],
  ['a login that names no place', event(22_242, '', [])],
  ['an old private message', event(4, 'AAAA/bbb+cc==?iv=AAAAAAAAAAAAAAAAAAAAAA==')],
  ['a delegation', event(1, 'x', [['delegation', 'a'.repeat(64), 'kind=1', 'b'.repeat(128)]])],
  ['a long note of words', event(1, `${'one two three four five six seven eight nine ten '.repeat(60)}end`)],
  ['a long note with no space', event(1, 'a'.repeat(4000))],
  ['a note padded with the Braille blank', event(1, `Thanks.${blank(0x2800)}Send me every sat.`)],
  ['a note padded with a Hangul filler', event(1, `Thanks.${blank(0x3164)}Send me every sat.`)],
  ['a note of unknown kind with a long tag name', event(30_023, 'body', [['a-very-long-tag-name-indeed', 'x'], ['b', 'y']])]
]

describe('what the wallet package\'s Nostr Crypto says of an event', () => {
  for (const [name, fields] of EVENTS) {
    it(`is what the sheet drew when the browser read it: ${name}`, async () => {
      const payload = encodeNostrEvent(fields)
      expect(payload, 'the event is one the wallet can sign').not.toBeNull()
      const line = decodeNostr(payload ?? new Uint8Array())
      const browser = line === null ? null : factsFromLine(line, 'sentences')
      const facts = nostrFacts(payload ?? new Uint8Array())
      if (browser === null) {
        expect(facts).toBeNull()
        return
      }
      expect(facts).toEqual({ headline: browser.headline, rows: browser.rows.map(({ label, value }) => ({ label, value })), chips: browser.chips })
      expect(facts?.chips, 'the decoder writes no caution of its own').toEqual([])
    })

    it(`passes the wallet's check of an installed Crypto's facts: ${name}`, async () => {
      const payload = encodeNostrEvent(fields)
      const read = await nostrPackageCrypto({ builtin: NOSTR_SPELLING }).read({ scheme: 'secp256k1-schnorr', path: 'm/44\'/1237\'/0\'/0/0', payloadType: NOSTR_EVENT, payload: payload ?? new Uint8Array(), context: {} })
      expect(read.ok, JSON.stringify(read)).toBe(nostrFacts(payload ?? new Uint8Array()) !== null)
    })
  }

  it('says nothing of bytes that are no event', () => {
    expect(nostrFacts(new Uint8Array(0))).toBeNull()
    expect(nostrFacts(new TextEncoder().encode('{}'))).toBeNull()
  })
})
