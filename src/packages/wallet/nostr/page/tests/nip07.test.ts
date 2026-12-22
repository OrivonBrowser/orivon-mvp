import { describe, expect, it } from 'vitest'
import { computeEventId } from '../../../../../wallet/nostr/nip01.js'
import type { UnsignedNostrEvent } from '../../../../../wallet/nostr/nip01.js'
import { DECLINED_WORDS, NIP04_WORDS, NostrRequestError, errorOfOrivon, keyOfAnswer, moduleEventOf, planNostrRequest, signedEventOf } from '../nip07.js'

const KEY = '7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e'
const OTHER_KEY = 'd41b22899549e1f3d335a31002cfd382174006e166d3e658e3a5eecdb6463573'
const SIGNATURE = 'ab'.repeat(64)
const EVENT: UnsignedNostrEvent = { created_at: 1_700_000_000, kind: 1, tags: [['t', 'orivon']], content: 'hello nostr' }

const refused = (code: string): unknown => expect.objectContaining({ code })

describe('planNostrRequest', () => {
  it('plans getPublicKey, and answers getRelays with an empty map and no grant', () => {
    expect(planNostrRequest('getPublicKey', undefined)).toEqual({ kind: 'public-key' })
    expect(planNostrRequest('getPublicKey', [])).toEqual({ kind: 'public-key' })
    expect(planNostrRequest('getRelays', undefined)).toEqual({ kind: 'value', value: {} })
  })

  it('plans signEvent with the four fields NIP-01 signs and no key of the page\'s', () => {
    expect(planNostrRequest('signEvent', [EVENT])).toEqual({ kind: 'sign', event: EVENT, pubkey: undefined })
  })

  it('keeps the key the page wrote on the event, lower-cased, to be held against the origin\'s own, and ignores an id and a signature it brought', () => {
    const named = planNostrRequest('signEvent', [{ ...EVENT, pubkey: KEY.toUpperCase(), id: 'whatever', sig: 'whatever' }])
    expect(named).toEqual({ kind: 'sign', event: EVENT, pubkey: KEY })
  })

  it('copies the tags, so the plan is not the page\'s object', () => {
    const tags = [['t', 'orivon']]
    const plan = planNostrRequest('signEvent', [{ ...EVENT, tags }])
    expect(plan.kind === 'sign' && plan.event.tags[0] !== tags[0]).toBe(true)
  })

  it('refuses an event with a field NIP-01 does not know, a malformed event and a malformed key before anything is asked', () => {
    const bad: unknown[] = [
      [], [EVENT, EVENT], ['text'], [null], [[EVENT]],
      [{ ...EVENT, extra: 1 }], [{ ...EVENT, created_at: -1 }], [{ ...EVENT, created_at: 1.5 }], [{ ...EVENT, kind: 70_000 }],
      [{ ...EVENT, tags: [[1]] }], [{ ...EVENT, tags: 'x' }], [{ ...EVENT, content: 5 }],
      [{ ...EVENT, pubkey: 'npub1xyz' }], [{ ...EVENT, pubkey: KEY.slice(1) }], [{ ...EVENT, pubkey: 7 }],
      undefined, 'text', { 0: EVENT }
    ]
    for (const params of bad) expect(() => planNostrRequest('signEvent', params), JSON.stringify(params)?.slice(0, 50)).toThrow(refused('invalid') as Error)
  })

  it('plans the two NIP-44 calls with the other person\'s key lower-cased', () => {
    expect(planNostrRequest('nip44.encrypt', [OTHER_KEY.toUpperCase(), 'a private message'])).toEqual({ kind: 'cipher', direction: 'encrypt', peer: OTHER_KEY, text: 'a private message' })
    expect(planNostrRequest('nip44.decrypt', [OTHER_KEY, 'payload'])).toEqual({ kind: 'cipher', direction: 'decrypt', peer: OTHER_KEY, text: 'payload' })
  })

  it('refuses a NIP-44 call with a key that is not 64 hexadecimal characters, a missing text or one that is too long', () => {
    for (const params of [[], [OTHER_KEY], ['npub1abc', 'x'], [OTHER_KEY, ''], [OTHER_KEY, 7], [OTHER_KEY, 'x'.repeat(100_001)], [OTHER_KEY, 'x', 'y'], 'x']) {
      expect(() => planNostrRequest('nip44.encrypt', params), JSON.stringify(params).slice(0, 40)).toThrow(refused('invalid') as Error)
      expect(() => planNostrRequest('nip44.decrypt', params), JSON.stringify(params).slice(0, 40)).toThrow(refused('invalid') as Error)
    }
  })

  it('names NIP-04 and refuses it, and never plans it as NIP-44', () => {
    for (const method of ['nip04.encrypt', 'nip04.decrypt']) {
      expect(() => planNostrRequest(method, [OTHER_KEY, 'text'])).toThrow(expect.objectContaining({ code: 'unavailable', message: NIP04_WORDS }) as Error)
    }
  })

  it('refuses a method it does not know, and the names an object literal would answer to', () => {
    for (const method of ['sign', 'Nostr', 'constructor', 'toString', '__proto__', 'hasOwnProperty', 'getPublicKey ', '']) {
      expect(() => planNostrRequest(method, undefined), method).toThrow(refused('invalid') as Error)
    }
  })
})

describe('moduleEventOf', () => {
  it('writes NIP-01\'s created_at as the module\'s createdAt and carries nothing else', () => {
    expect(moduleEventOf(EVENT)).toEqual({ createdAt: 1_700_000_000, kind: 1, tags: [['t', 'orivon']], content: 'hello nostr' })
  })
})

describe('keyOfAnswer', () => {
  it('reads the hexadecimal key of the module\'s answer and refuses anything else', () => {
    expect(keyOfAnswer({ hex: KEY, npub: 'npub1x' })).toBe(KEY)
    for (const answer of [null, 'x', {}, { hex: KEY.toUpperCase() }, { hex: KEY.slice(1) }, { hex: 7 }]) expect(() => keyOfAnswer(answer)).toThrow(refused('internal') as Error)
  })
})

describe('signedEventOf', () => {
  async function answer (overrides: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return { id: await computeEventId({ ...EVENT, pubkey: KEY }), pubkey: KEY, createdAt: EVENT.created_at, kind: EVENT.kind, tags: EVENT.tags, content: EVENT.content, sig: SIGNATURE, ...overrides }
  }

  it('writes the signed event as NIP-07 does, with created_at', async () => {
    expect(await signedEventOf(EVENT, await answer(), KEY)).toEqual({ ...EVENT, id: await computeEventId({ ...EVENT, pubkey: KEY }), pubkey: KEY, sig: SIGNATURE })
  })

  it('refuses an event signed under another key than the one this origin was given, even when its id is right for that key', async () => {
    const other = await answer({ pubkey: OTHER_KEY, id: await computeEventId({ ...EVENT, pubkey: OTHER_KEY }) })
    await expect(signedEventOf(EVENT, other, KEY)).rejects.toThrow(refused('internal') as Error)
  })

  it('refuses an id that is not the NIP-01 hash of the event, and every field that is not the one asked about', async () => {
    const bad: Array<Record<string, unknown>> = [
      { id: 'a'.repeat(64) }, { id: 5 }, { createdAt: EVENT.created_at + 1 }, { kind: 7 }, { content: 'another' }, { tags: [] }, { tags: [['t', 'other']] }, { sig: 'short' }, { sig: SIGNATURE.toUpperCase() }
    ]
    for (const overrides of bad) await expect(signedEventOf(EVENT, await answer(overrides), KEY), JSON.stringify(overrides)).rejects.toThrow(refused('internal') as Error)
    for (const value of [null, undefined, 'x', 7]) await expect(signedEventOf(EVENT, value, KEY)).rejects.toThrow(refused('internal') as Error)
  })
})

describe('errorOfOrivon', () => {
  it('turns a Reject, a decline, a closed question and a withdrawn grant into the one decline, and keeps no detail of the rest', () => {
    for (const code of ['denied', 'closed', 'revoked']) expect(errorOfOrivon(code)).toMatchObject({ code: 'denied', message: DECLINED_WORDS })
    expect(errorOfOrivon('invalid')).toMatchObject({ code: 'invalid' })
    expect(errorOfOrivon('unavailable')).toMatchObject({ code: 'unavailable' })
    expect(errorOfOrivon('limit')).toMatchObject({ code: 'limit' })
    expect(errorOfOrivon('timeout')).toMatchObject({ code: 'timeout' })
    expect(errorOfOrivon('platform-specific')).toMatchObject({ code: 'internal', message: 'Internal error' })
    expect(errorOfOrivon('denied')).toBeInstanceOf(NostrRequestError)
  })
})
