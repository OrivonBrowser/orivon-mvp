import { describe, expect, it } from 'vitest'
import { hexToBytes } from '@noble/hashes/utils.js'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { signSchnorr } from '../../../../wallet/keys/secp256k1.js'
import { NOSTR_SCHEME } from '../../../../wallet/nostr/nostr-code.js'
import { decodePlain, encodePlain } from '../../../../wallet/plain-wire.js'
import { nostrEventDigest } from '../../../../wallet/sign-payloads/nostr.js'
import table from '../../../../standards/coins/nostr-0-1.vectors.json'
import { createNostrRules } from '../provider.js'

const [first] = table.nip06
const KEY = hexToBytes(first?.privateKey ?? '')
const PUBKEY = hexToBytes(first?.xOnlyPublicKey ?? '')
const PATH = 'm/44\'/1237\'/0\'/0/0'
const FROM = { path: PATH, scheme: NOSTR_SCHEME, address: first?.npub ?? '' }
const EVENT = { createdAt: 1_700_000_000, kind: 1, tags: [['t', 'orivon']], content: 'hello' }
const context = {} as unknown as IntegrationCallContext
const rules = createNostrRules()
const call = async (name: string, ...args: unknown[]): Promise<Record<string, unknown>> => await (rules[name] as (context: IntegrationCallContext, ...given: unknown[]) => Promise<Record<string, unknown>>)(context, ...args)
const operation = (name: string, ...args: unknown[]): string => encodePlain({ name, args }, 262_144) ?? ''

describe('the functions the Nostr Crypto answers to CRYPTO_RULES_0_2', () => {
  it('spells the npub of a key for its coin, and nothing for another coin or a key that is no point of the curve', async () => {
    expect(await call('addressFromKey', 'NOSTR_0_1', PUBKEY, PATH, null)).toBe(first?.npub)
    expect(await call('addressFromKey', 'ETH_0_1', PUBKEY, PATH, null)).toBeNull()
    expect(await call('addressFromKey', 'NOSTR_0_1', new Uint8Array(32).fill(255), PATH, null)).toBeNull()
    expect(await call('addressFromKey', 'NOSTR_0_1', 'not bytes', PATH, null)).toBeNull()
  })

  it('prepares the request an Account signs for one event, reads it into facts, and finishes the answer into the signed event', async () => {
    const text = operation('signEvent', EVENT)
    const prepared = await call('prepare', 'NOSTR_0_1', text, FROM)
    expect(prepared).toMatchObject({ ok: true, request: { scheme: NOSTR_SCHEME, path: PATH, payloadType: 'nostr-event' } })
    expect(typeof prepared['carry']).toBe('string')
    const { payload } = prepared['request'] as { payload: Uint8Array }

    const read = await call('read', 'NOSTR_0_1', { scheme: NOSTR_SCHEME, path: PATH, payloadType: 'nostr-event', payload, context: {} })
    expect(read).toMatchObject({ ok: true, facts: { headline: 'Sign a note (kind 1).', chips: [] } })

    const digest = await nostrEventDigest(payload, PUBKEY)
    const finished = await call('finish', 'NOSTR_0_1', text, prepared['carry'], signSchnorr(digest ?? new Uint8Array(), KEY), [])
    expect(finished['ok']).toBe(true)
    expect(decodePlain(finished['result'], 262_144)).toMatchObject({ pubkey: first?.xOnlyPublicKey, kind: 1, content: 'hello' })
  })

  it('refuses a signature that is not the key\'s over this event, an operation that is no event, and a call of another coin', async () => {
    const text = operation('signEvent', EVENT)
    const prepared = await call('prepare', 'NOSTR_0_1', text, FROM)
    expect(await call('finish', 'NOSTR_0_1', text, prepared['carry'], new Uint8Array(64), [])).toEqual({ ok: false, reason: 'bad-signature' })
    expect(await call('prepare', 'NOSTR_0_1', operation('nip44Encrypt', 'ab'.repeat(32), 'x'), FROM)).toEqual({ ok: false, reason: 'unsupported-operation' })
    expect(await call('prepare', 'NOSTR_0_1', operation('signEvent', { ...EVENT, pubkey: first?.xOnlyPublicKey }), FROM)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await call('prepare', 'ETH_0_1', text, FROM)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await call('prepare', 'NOSTR_0_1', 'not an operation', FROM)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await call('prepare', 'NOSTR_0_1', text, { path: PATH })).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await call('finish', 'NOSTR_0_1', text, 5, new Uint8Array(64), [])).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await call('finish', 'NOSTR_0_1', text, null, 'a signature', [])).toEqual({ ok: false, reason: 'bad-arguments' })
  })

  it('reads nothing that is no event, empty, past the standard\'s bound, or of another coin', async () => {
    const request = (payload: Uint8Array) => ({ scheme: NOSTR_SCHEME, path: PATH, payloadType: 'nostr-event', payload, context: {} })
    expect(await call('read', 'NOSTR_0_1', request(new TextEncoder().encode('{}')))).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await call('read', 'NOSTR_0_1', request(new Uint8Array(0)))).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await call('read', 'NOSTR_0_1', request(new Uint8Array(262_145)))).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await call('read', 'ETH_0_1', request(new TextEncoder().encode('{}')))).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await call('read', 'NOSTR_0_1', 'not a request')).toEqual({ ok: false, reason: 'bad-arguments' })
  })
})
