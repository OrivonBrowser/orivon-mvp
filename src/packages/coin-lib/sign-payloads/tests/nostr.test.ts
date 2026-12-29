import { describe, expect, it } from 'vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import vectors from '../../../../standards/coins/nostr-0-1.vectors.json'
import { encodeNostrEvent, MAX_CONTENT_CHARS, MAX_EVENT_PAYLOAD_BYTES, MAX_TAG_ITEMS, MAX_TAGS, nostrEventDigest, parseNostrEvent, readNostrEvent } from '../nostr.js'
import { isPayloadType } from '../index.js'

const event = { created_at: 1_700_000_000, kind: 1, tags: [['t', 'orivon']], content: 'hello' }
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('the nostr-event payload', () => {
  it('is a payload type an Account may sign', () => {
    expect(isPayloadType('nostr-event')).toBe(true)
  })

  it('is the four fields as JSON in one order, and reads back to the event', () => {
    const payload = encodeNostrEvent(event)
    expect(new TextDecoder().decode(payload ?? new Uint8Array())).toBe('{"created_at":1700000000,"kind":1,"tags":[["t","orivon"]],"content":"hello"}')
    expect(readNostrEvent(payload ?? new Uint8Array())).toEqual(event)
  })

  it('is one payload for one event: whitespace, another order, a duplicated key and another spelling are not read', () => {
    const forms = [
      '{ "created_at":1700000000,"kind":1,"tags":[],"content":"x"}',
      '{"kind":1,"created_at":1700000000,"tags":[],"content":"x"}',
      '{"created_at":1,"created_at":1700000000,"kind":1,"tags":[],"content":"x"}',
      '{"created_at":1700000000,"kind":1,"tags":[],"content":"\\u0078"}',
      '{"created_at":1700000000.0,"kind":1,"tags":[],"content":"x"}'
    ]
    expect(readNostrEvent(bytes('{"created_at":1700000000,"kind":1,"tags":[],"content":"x"}'))).not.toBeNull()
    for (const form of forms) expect(readNostrEvent(bytes(form)), form).toBeNull()
    expect(readNostrEvent(Uint8Array.of(0xc3, 0x28))).toBeNull()
    expect(readNostrEvent(bytes('[]'))).toBeNull()
  })

  it('has the id and signature rows the vectors publish', async () => {
    for (const row of vectors.events) {
      const payload = encodeNostrEvent({ created_at: row.created_at, kind: row.kind, tags: row.tags, content: row.content })
      const digest = await nostrEventDigest(payload ?? new Uint8Array(), hexToBytes(row.pubkey))
      expect(bytesToHex(digest ?? new Uint8Array()), row.serialized).toBe(row.id)
    }
  })

  it('digests nothing for a payload that is not an event or a key that is not 32 bytes', async () => {
    const payload = encodeNostrEvent(event) ?? new Uint8Array()
    expect(await nostrEventDigest(bytes('{}'), new Uint8Array(32))).toBeNull()
    expect(await nostrEventDigest(payload, new Uint8Array(33))).toBeNull()
  })
})

describe('what is an event', () => {
  it('has exactly created_at, kind, tags and content', () => {
    expect(parseNostrEvent(event)).toEqual(event)
    expect(parseNostrEvent({ ...event, pubkey: 'a'.repeat(64) })).toBeNull()
    expect(parseNostrEvent({ ...event, id: 'a' })).toBeNull()
    const { content, ...short } = event
    expect(content).toBe('hello')
    expect(parseNostrEvent(short)).toBeNull()
    expect(parseNostrEvent([event])).toBeNull()
    expect(parseNostrEvent(null)).toBeNull()
    expect(parseNostrEvent(Object.assign(Object.create({ kind: 1 }) as object, { created_at: 1, tags: [], content: '' }))).toBeNull()
  })

  it('holds a whole created_at from 0, a kind from 0 to 65535, tags of text and text', () => {
    for (const created of [-1, 1.5, Number.NaN, 2 ** 53, '1', null]) expect(parseNostrEvent({ ...event, created_at: created }), String(created)).toBeNull()
    for (const kind of [-1, 65_536, 1.5, '1', null]) expect(parseNostrEvent({ ...event, kind }), String(kind)).toBeNull()
    expect(parseNostrEvent({ ...event, kind: 0, created_at: 0 })).not.toBeNull()
    expect(parseNostrEvent({ ...event, kind: 65_535 })).not.toBeNull()
    for (const tags of [[[]], [['a', 1]], ['a'], [[null]], 'a', null]) expect(parseNostrEvent({ ...event, tags }), JSON.stringify(tags)).toBeNull()
    expect(parseNostrEvent({ ...event, content: 5 })).toBeNull()
  })

  it('stays within the limits of the module', () => {
    expect(parseNostrEvent({ ...event, content: 'a'.repeat(MAX_CONTENT_CHARS) })).not.toBeNull()
    expect(parseNostrEvent({ ...event, content: 'a'.repeat(MAX_CONTENT_CHARS + 1) })).toBeNull()
    expect(parseNostrEvent({ ...event, tags: Array.from({ length: MAX_TAGS }, () => ['t']) })).not.toBeNull()
    expect(parseNostrEvent({ ...event, tags: Array.from({ length: MAX_TAGS + 1 }, () => ['t']) })).toBeNull()
    expect(parseNostrEvent({ ...event, tags: [Array.from({ length: MAX_TAG_ITEMS + 1 }, () => 't')] })).toBeNull()
  })

  it('makes no payload past what the decoder reads', () => {
    const fat = { ...event, content: '€'.repeat(MAX_CONTENT_CHARS), tags: Array.from({ length: 20 }, () => ['t', '€'.repeat(4000)]) }
    expect(parseNostrEvent(fat)).not.toBeNull()
    expect(new TextEncoder().encode(JSON.stringify(fat)).length).toBeGreaterThan(MAX_EVENT_PAYLOAD_BYTES)
    expect(encodeNostrEvent(fat)).toBeNull()
  })

  it('writes nothing NIP-01 leaves to the library: a control character other than the seven it escapes, a lone surrogate', () => {
    for (const bad of ['\u0000', '\u0001', '\u0007', '\u000b', '\u001f', '\ud800', '\udc00', 'a\ud83d', '\ude00b']) {
      expect(parseNostrEvent({ ...event, content: bad }), JSON.stringify(bad)).toBeNull()
      expect(parseNostrEvent({ ...event, tags: [['t', bad]] }), JSON.stringify(bad)).toBeNull()
    }
    for (const fine of ['\b\t\n\f\r', '\u007f', ' ', '😀', '‏']) expect(parseNostrEvent({ ...event, content: fine }), JSON.stringify(fine)).not.toBeNull()
  })
})
