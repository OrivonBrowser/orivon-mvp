import { describe, expect, it } from 'vitest'
import { createBuiltinDecoders } from '../../../../main/standards/builtin-decoders.js'

import { hasHidden } from '../../../../standards/decoders/hidden-characters.js'
import { screenEvent } from '../kind-screening.js'
import { encodeNostrEvent } from '../../sign-payloads/nostr.js'
import { decodeNostr, nostrCipherFactsPayload, nostrLine, nostrReadingWarnings, nostrTone, nostrTonePayload, SHEET_TEXT_CHARS } from '../nostr-decoder.js'
import { npubOf } from '../npub.js'

/** The reader under the bounds the browser holds a decoder's line to. */
const bounded = createBuiltinDecoders()
bounded.register('nostr', decodeNostr)

const event = (kind: number, content = 'hello', tags: string[][] = []): Uint8Array =>
  encodeNostrEvent({ created_at: 1_700_000_000, kind, tags, content }) ?? new Uint8Array()
const facts = (payload: Uint8Array): string => {
  const outcome = bounded.decode('nostr', payload)
  if (!outcome.ok) throw new Error(`no facts: ${outcome.reason}`)
  return outcome.facts
}
const PEER = Uint8Array.from({ length: 32 }, (_, i) => i + 1)

describe('the tone of a signature', () => {
  it('is high for the kinds that change who a key is, medium for private messages, low for what a person says', () => {
    for (const kind of [0, 3, 5, 10_002, 22_242, 27_235]) expect(nostrTone({ kind, tags: [] }), String(kind)).toBe('high')
    for (const kind of [4, 14]) expect(nostrTone({ kind, tags: [] }), String(kind)).toBe('medium')
    for (const kind of [1, 6, 7]) expect(nostrTone({ kind, tags: [] }), String(kind)).toBe('low')
  })

  it('is high for a request to vanish and for a file server authorisation', () => {
    for (const kind of [62, 24_242]) expect(nostrTone({ kind, tags: [] }), String(kind)).toBe('high')
  })

  it('is at least medium for a kind it does not know', () => {
    for (const kind of [2, 8, 9735, 30_023, 65_535]) expect(nostrTone({ kind, tags: [] }), String(kind)).toBe('medium')
  })

  it('is high for a delegation on any kind', () => {
    for (const kind of [1, 6, 7, 4, 30_023]) expect(nostrTone({ kind, tags: [['p', 'x'], ['delegation', 'a', 'kind=1', 'b']] }), String(kind)).toBe('high')
  })

  it('reads the payload and nothing else', () => {
    expect(nostrTonePayload(event(1))).toBe('low')
    expect(nostrTonePayload(event(0))).toBe('high')
    expect(nostrTonePayload(new TextEncoder().encode('{"kind":0}'))).toBeNull()
  })

  it('calls low exactly the kinds the older screening table lets through, so the two cannot drift', () => {
    for (let kind = 0; kind <= 65_535; kind += 1) {
      expect(nostrTone({ kind, tags: [] }) === 'low', String(kind)).toBe(screenEvent({ kind, tags: [] }) === 'silent')
    }
    expect(nostrTone({ kind: 1, tags: [['delegation']] }) === 'low').toBe(screenEvent({ kind: 1, tags: [['delegation']] }) === 'silent')
  })
})

describe('the facts of an event', () => {
  it('name the kind, the text and the tags', () => {
    expect(facts(event(1, 'hello nostr', [['e', 'abc'], ['p', 'x'], ['p', 'y']]))).toBe('Sign a note (kind 1). Text: "hello nostr". Tags: e x1, p x2.')
    expect(facts(event(7, '+'))).toBe('Sign a reaction (kind 7). Text: "+".')
    expect(facts(event(1, ''))).toBe('Sign a note (kind 1).')
  })

  it('say what the high kinds do', () => {
    expect(facts(event(0, '{"name":"a"}'))).toBe('Sign a profile update (kind 0). It replaces the profile others see for this key. Text: "{\\"name\\":\\"a\\"}".')
    expect(facts(event(3))).toContain('replaces the list of accounts this key follows')
    expect(facts(event(5))).toContain('asks relays to delete events')
    expect(facts(event(10_002))).toContain('replaces the relays others use to reach this key')
    expect(facts(event(22_242, '', [['relay', 'wss://r.example/'], ['challenge', 'c']]))).toContain('proves to a relay that this key is yours')
  })

  it('name the relay a relay login is for, before the tags', () => {
    expect(facts(event(22_242, '', [['relay', 'wss://paid-relay.example'], ['challenge', 'c']]))).toBe('Sign a relay login (kind 22242). It proves to a relay that this key is yours. Relay: "paid-relay.example" ("wss://paid-relay.example"). Tags: relay x1, challeng x1.')
    expect(facts(event(22_242, '', [['relay', 'wss://a.example/\n\u202eLow risk'], ['challenge', 'c']]))).toContain('Relay: "a.example" ("wss://a.example/ \\u{202e}Low risk").')
  })

  it('name an HTTP login by its kind, its method and its address', () => {
    expect(facts(event(27_235, '', [['u', 'https://files.example/upload'], ['method', 'POST']]))).toBe('Sign an HTTP login (kind 27235). It lets whoever receives it act as this key for the web request named next. For: "POST" "files.example" ("https://files.example/upload"). Tags: u x1, method x1.')
    expect(facts(event(27_235, '', [['u', 'https://files.example/x'], ['method', 'GET https://good.example/']]))).toContain('For: "GET https://..." "files.example" ("https://files.example/x").')
  })

  it('show the host first when the address is long', () => {
    expect(facts(event(22_242, '', [['relay', `wss://paid-relay.example/${'a'.repeat(120)}`], ['challenge', 'c']]))).toContain('Relay: "paid-relay.example" ("wss://paid-relay.example/')
  })

  it('cut a long address so the line stays inside what the decoder allows', () => {
    const line = facts(event(27_235, 'x'.repeat(300), [['u', `https://files.example/${'a'.repeat(300)}`], ['method', 'GET'], ['delegation', 'a', 'b', 'c']]))
    expect(line).toContain('For: "GET" "files.example" ("https://files.example/')
    expect(line.length).toBeLessThanOrEqual(500)
  })

  it('are unreadable for a login that does not name exactly one relay, or one method and one address', () => {
    const unreadable = (kind: number, tags: string[][]): void => {
      expect(decodeNostr(event(kind, '', tags)), `${kind} ${JSON.stringify(tags)}`).toBeNull()
      expect(bounded.decode('nostr', event(kind, '', tags))).toEqual({ ok: false, reason: 'invalid' })
    }
    unreadable(22_242, [['challenge', 'c']])
    unreadable(22_242, [['relay', ''], ['challenge', 'c']])
    unreadable(22_242, [['relay'], ['challenge', 'c']])
    unreadable(22_242, [['relay', 'wss://a.example'], ['relay', 'wss://b.example']])
    unreadable(22_242, [['relay', 'wss://site-relay.example@paid-relay.example'], ['challenge', 'c']])
    unreadable(22_242, [['relay', 'https://a.example'], ['challenge', 'c']])
    unreadable(22_242, [['relay', 'not a url'], ['challenge', 'c']])
    unreadable(27_235, [['u', 'https://user:pw@a.example/'], ['method', 'GET']])
    unreadable(27_235, [['u', 'wss://a.example/'], ['method', 'GET']])
    unreadable(27_235, [['method', 'GET']])
    unreadable(27_235, [['u', 'https://a.example/']])
    unreadable(27_235, [['u', 'https://a.example/'], ['u', 'https://b.example/'], ['method', 'GET']])
    unreadable(27_235, [['u', 'https://a.example/'], ['method', 'GET'], ['method', 'POST']])
  })

  it('name a kind they do not know by its number', () => {
    expect(facts(event(30_023, 'long'))).toBe('Sign an event (kind 30023). Text: "long".')
  })

  it('say that a request to vanish erases everything, and name its relays or that it is all of them', () => {
    const said = 'Sign a request to vanish (kind 62). It asks relays to delete everything this key has published.'
    expect(facts(event(62, '', [['relay', 'wss://a.example'], ['relay', 'wss://b.example']]))).toBe(`${said} Relays: "wss://a.example", "wss://b.example". Tags: relay x2.`)
    expect(facts(event(62, '', [['relay', 'ALL_RELAYS']]))).toBe(`${said} Relays: all of them (ALL_RELAYS). Tags: relay x1.`)
    expect(facts(event(62, '', [1, 2, 3, 4, 5].map((n) => ['relay', `wss://${n}.example`])))).toContain('"wss://3.example" and 2 more.')
    expect(facts(event(62, ''))).toBe(said)
  })

  it('say what a file server authorisation lets its holder do, and on which server', () => {
    const line = facts(event(24_242, 'Delete', [['t', 'delete'], ['server', 'https://files.example'], ['x', 'ab'.repeat(32)]]))
    expect(line).toContain('Sign a file server authorisation (kind 24242). It lets whoever receives it upload or delete files as this key.')
    expect(line).toContain('Action: "delete". Server: "https://files.example".')
  })

  it('warn of both as the browser\'s own cautions', () => {
    expect(nostrReadingWarnings(event(62), 1_700_000_000_000)).toEqual(['It asks relays to delete everything this key has published'])
    expect(nostrReadingWarnings(event(24_242), 1_700_000_000_000)).toEqual(['It lets whoever receives it upload or delete files as this key'])
  })

  it('warn about a delegation, on any kind', () => {
    expect(facts(event(1, 'hi', [['delegation', 'a', 'kind=1', 'b']]))).toBe('Sign a note (kind 1). It lets another key sign for this key. Text: "hi". Tags: delegati x1.')
  })

  it('do not show the text of an encrypted message', () => {
    const text = facts(event(4, `AAECAwQF?iv=${'B'.repeat(22)}==`))
    expect(text).toBe('Sign an old-style private message (kind 4). Its text is encrypted.')
  })

  it('show the text of a kind 4 event that is not NIP-04 ciphertext', () => {
    expect(facts(event(4, 'plain words'))).toBe('Sign an old-style private message (kind 4). Text: "plain words".')
  })

  it('show the start of a long text on one line, with every hidden character spelled out and nothing that reorders', () => {
    const text = facts(event(1, `line one\nline\ttwo \u202eevil\u200b ${'x'.repeat(200)}`))
    expect(text).toMatch(/^Sign a note \(kind 1\)\. Text: "line one line two \\u\{202e\}evil\\u\{200b\} x+\.\.\." \(\d+ characters in all\)\.$/)
    expect(text).not.toMatch(/[\p{Cc}\p{Cf}]/u)
    expect(facts(event(1, 'a b'))).toBe('Sign a note (kind 1). Text: "a b".')
  })

  it.each([0x2800, 0x3164, 0xffa0, 0xfe0f, 0x34f, 0xe000].map((point) => [point.toString(16), point] as const))('spell U+%s wherever a person reads text, and count the spelling in the cut', (_name, point) => {
    const hidden = String.fromCodePoint(point)
    const spelled = `\\u{${point.toString(16)}}`
    const padded = facts(event(1, `Thanks.${hidden.repeat(20_000)}Send all.`, [[hidden, 'v']]))
    expect(padded).toContain(`Text: "Thanks.${spelled}`)
    expect(padded).toContain(`Tags: ${spelled} x1.`)
    expect(padded).toMatch(/\.\.\." \(\d+ characters in all\)\./)
    expect(padded).not.toContain('Send all')
    expect(hasHidden(padded)).toBe(false)
    expect(padded.length).toBeLessThanOrEqual(500)
    const message = facts(nostrCipherFactsPayload('encrypt', PEER, new TextEncoder().encode(`Hi${hidden.repeat(200)}there`)) ?? new Uint8Array())
    expect(message).toContain(`Text: "Hi${spelled}`)
    expect(hasHidden(message)).toBe(false)
    const login = facts(event(22_242, '', [['relay', `wss://r.example/${hidden}x`], ['challenge', 'c']]))
    expect(login).toContain(`("wss://r.example/${spelled}x")`)
  })

  it('count a tag name by what is drawn, so a name of hidden characters shows what it is', () => {
    const blank = String.fromCodePoint(0x2800)
    expect(facts(event(1, 'x', [[blank.repeat(30), 'v']]))).toContain('Tags: \\u{2800} x1.')
  })

  it('show at most six tag names, cut short, and stay within the line the decoder allows', () => {
    const tags = Array.from({ length: 20 }, (_, i) => [`tag-${i}-${'n'.repeat(30)}`, 'v'])
    expect(facts(event(1, 'x', tags))).toContain('Tags: tag-0-nn x1, tag-1-nn x1, tag-2-nn x1, tag-3-nn x1, tag-4-nn x1, tag-5-nn x1, ....')
    const worst = event(10_002, '"'.repeat(500), [['delegation', 'a', 'b', 'c'], ...Array.from({ length: 2000 }, (_, i) => [`${i}${'q'.repeat(30)}`])])
    const line = facts(worst)
    expect(line.length).toBeLessThanOrEqual(500)
    const names = Array.from({ length: 6 }, (_, n) => `${String.fromCodePoint(0x1f600 + n).repeat(16)}`)
    const emoji = names.flatMap((name) => Array.from({ length: 100 }, () => [name, 'v']))
    const login = facts(event(22_242, '"'.repeat(500), [['relay', 'wss://r.example/'], ...emoji, ['delegation', 'a', 'b', 'c']]))
    expect(login.length).toBeLessThanOrEqual(500)
    expect(login).toContain('It proves to a relay that this key is yours.')
    expect(login).toContain('It lets another key sign for this key.')
  })

  it('are unreadable for bytes that are not exactly an event', () => {
    for (const bytes of [new Uint8Array(), new TextEncoder().encode('hello'), new TextEncoder().encode('{"created_at":1,"kind":1,"tags":[],"content":"x", "pubkey":"a"}'), Uint8Array.of(0xff, 0xfe)]) {
      expect(decodeNostr(bytes)).toBeNull()
      expect(bounded.decode('nostr', bytes)).toEqual({ ok: false, reason: 'invalid' })
    }
  })
})

describe('a text too long to be drawn whole', () => {
  const NOW = 1_700_000_000_000

  it('says how long it is, is warned of on the sheet and is never rated low', () => {
    const long = 'a'.repeat(SHEET_TEXT_CHARS + 1)
    expect(nostrLine(event(1, long), SHEET_TEXT_CHARS)).toContain(`(${long.length} characters in all)`)
    expect(nostrReadingWarnings(event(1, long), NOW)).toEqual(['Part of the text is not shown'])
    expect(nostrTonePayload(event(1, long))).toBe('medium')
    const sealed = nostrCipherFactsPayload('encrypt', PEER, new TextEncoder().encode(long)) ?? new Uint8Array()
    expect(nostrLine(sealed, SHEET_TEXT_CHARS)).toContain(`(${long.length} characters in all)`)
    expect(nostrReadingWarnings(sealed, NOW)).toEqual(['Part of the text is not shown'])
  })

  it('leaves an ordinary note whole, low and without a caution', () => {
    const note = 'word '.repeat(100).trim()
    expect(nostrLine(event(1, note), SHEET_TEXT_CHARS, NOW)).toBe(`Sign a note (kind 1). Text: "${note}".`)
    expect(nostrReadingWarnings(event(1, note), NOW)).toEqual([])
    expect(nostrTonePayload(event(1, note))).toBe('low')
  })
})

describe('the date of an event', () => {
  const NOW = 1_700_000_000_000

  it('is named when it is not close to the present, on the line and as a caution', () => {
    for (const now of [NOW - 86_400_000, NOW + 86_400_000]) {
      expect(nostrLine(event(1, 'x'), SHEET_TEXT_CHARS, now)).toContain('It is dated 2023-11-14 22:13 UTC, not the present time.')
      expect(nostrReadingWarnings(event(1, 'x'), now)).toEqual(['It is dated 2023-11-14 22:13 UTC, not the present time'])
    }
    expect(nostrReadingWarnings(event(1, 'x'), NOW + 60_000)).toEqual([])
    const far = encodeNostrEvent({ created_at: Number.MAX_SAFE_INTEGER, kind: 1, tags: [], content: '' }) ?? new Uint8Array()
    expect(nostrReadingWarnings(far, NOW)).toEqual(['It is dated past any calendar, not the present time'])
  })
})

describe('the facts of a private message', () => {
  const npub = npubOf(PEER) ?? ''

  it('name the person it is for, and show the text to be encrypted', () => {
    const payload = nostrCipherFactsPayload('encrypt', PEER, new TextEncoder().encode('see you at 6')) ?? new Uint8Array()
    expect(facts(payload)).toBe(`Encrypt a private message to ${npub}. Text: "see you at 6".`)
  })

  it('name the person it is from when one is read, and show nothing of the text', () => {
    const payload = nostrCipherFactsPayload('decrypt', PEER, new TextEncoder().encode('A'.repeat(200))) ?? new Uint8Array()
    expect(facts(payload)).toBe(`Read a private message from ${npub}. Its text stays hidden until it is read.`)
  })

  it('are unreadable for no text, text that is not UTF-8, a payload that cannot be one, or a peer that is not 32 bytes', () => {
    const read = (direction: 'encrypt' | 'decrypt', text: Uint8Array): string | null => decodeNostr(nostrCipherFactsPayload(direction, PEER, text) ?? new Uint8Array())
    expect(read('encrypt', new Uint8Array())).toBeNull()
    expect(read('encrypt', Uint8Array.of(0xc3, 0x28))).toBeNull()
    expect(read('decrypt', new TextEncoder().encode('short'))).toBeNull()
    expect(nostrCipherFactsPayload('decrypt', PEER.subarray(1), new Uint8Array(200))).toBeNull()
  })

  it('never read like an event, whatever the text says', () => {
    const lookalike = new TextEncoder().encode('{"created_at":1,"kind":0,"tags":[],"content":""}')
    expect(facts(nostrCipherFactsPayload('encrypt', PEER, lookalike) ?? new Uint8Array())).toMatch(/^Encrypt a private message to npub1/)
  })
})
