import { describe, expect, it } from 'vitest'
import { hexToBytes } from '@noble/hashes/utils.js'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { riskLevelOf } from '../../../../main/consent/risk-scale.js'
import { MAX_PLAINTEXT_BYTES } from '../../../../wallet/account.js'
import { conversationKey, decrypt, encrypt } from '../../../coin-lib/nostr/nip44.js'
import { NOSTR_SCHEME } from '../../../coin-lib/nostr/nostr-code.js'
import { decodePlain, encodePlain } from '../../../../wallet/plain-wire.js'
import table from '../../../../standards/coins/nostr-0-1.vectors.json'
import { createNostrRules } from '../provider.js'

const [first, second] = table.nip06
const KEY = hexToBytes(first?.privateKey ?? '')
const PEER = second?.xOnlyPublicKey ?? ''
const PATH = 'm/44\'/1237\'/0\'/0/0'
const FROM = { path: PATH, scheme: NOSTR_SCHEME, address: first?.npub ?? '' }
const ABOUT = { origin: 'https://notes.example' }
const context = {} as unknown as IntegrationCallContext
const rules = createNostrRules()
const call = async (name: string, ...args: unknown[]): Promise<Record<string, unknown>> => await (rules[name] as (context: IntegrationCallContext, ...given: unknown[]) => Promise<Record<string, unknown>>)(context, ...args)
const operation = (name: string, ...args: unknown[]): string => encodePlain({ name, args }, 262_144) ?? ''
const prepare = async (name: string, ...args: unknown[]): Promise<Record<string, unknown>> => await call('prepare', 'NOSTR_0_1', operation(name, ...args), FROM, null, ABOUT)
const read = async (request: unknown): Promise<Record<string, unknown>> => await call('read', 'NOSTR_0_1', request, [], ABOUT, null)
const finish = async (name: string, answer: Uint8Array): Promise<Record<string, unknown>> => await call('finish', 'NOSTR_0_1', operation(name, PEER, 'x'), null, answer, [])
const event = (kind: number, tags: string[][] = []) => ({ createdAt: Math.floor(Date.now() / 1000), kind, tags, content: 'hello' })
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const riskOf = async (kind: number, tags: string[][] = []): Promise<string> => {
  const { request } = await prepare('signEvent', event(kind, tags))
  return riskLevelOf((await read(request))['risk'] as number)
}

describe('what a call of NOSTR_0_1 asks for', () => {
  it('answers the public key with no Account, in both spellings', async () => {
    const answered = await prepare('getPublicKey')
    expect(answered).toMatchObject({ ok: true, kind: 'answer' })
    expect(decodePlain(answered['value'] as string, 262_144)).toEqual({ hex: first?.xOnlyPublicKey, npub: first?.npub })
    expect(await prepare('getPublicKey', 'x')).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await call('prepare', 'NOSTR_0_1', operation('getPublicKey'), { ...FROM, scheme: 'secp256k1-ecdsa' }, null, ABOUT)).toEqual({ ok: false, reason: 'bad-arguments' })
  })

  it('names what a signature asks, and no key beside the signing one', async () => {
    const prepared = await prepare('signEvent', event(1))
    expect(prepared).toMatchObject({ ok: true, kind: 'sign', asks: 'sign a Nostr event', request: { path: PATH, payloadType: 'nostr-event' } })
    expect(prepared).not.toHaveProperty('keys')
  })

  it('hands the Account the cipher call at the site\'s path, and the facts the bytes of the same peer and text', async () => {
    const sealed = await prepare('nip44Encrypt', PEER, 'meet at noon')
    expect(sealed).toMatchObject({ ok: true, kind: 'cipher', asks: 'encrypt a private message', cipher: { direction: 'encrypt', path: PATH, peer: hexToBytes(PEER), payload: bytes('meet at noon') } })
    expect(sealed['request']).toMatchObject({ path: PATH, scheme: 'nip44-v2', payloadType: 'nip44-v2' })
    const { facts, risk } = await read(sealed['request'])
    expect(riskLevelOf(risk as number)).toBe('high')
    expect((facts as { headline: string }).headline).toContain('Encrypt a private message to npub1')
    expect(JSON.stringify(facts)).toContain('meet at noon')

    const payload = new TextDecoder().decode(encrypt(bytes('meet at noon'), conversationKey(KEY, hexToBytes(PEER))))
    const opened = await prepare('nip44Decrypt', PEER, payload)
    expect(opened).toMatchObject({ ok: true, kind: 'cipher', asks: 'read a private message', cipher: { direction: 'decrypt', payload: bytes(payload) } })
    const reading = await read(opened['request'])
    expect(riskLevelOf(reading['risk'] as number)).toBe('high')
    expect(JSON.stringify(reading['facts'])).toContain('Read a private message from npub1')
    expect(JSON.stringify(reading['facts'])).not.toContain('meet at noon')
  })

  it('refuses a cipher call of the wrong shape, an unknown function, and, with no `about`, every call but signEvent', async () => {
    for (const args of [[PEER], ['ab', 'x'], [PEER, ''], [PEER, 'a'.repeat(MAX_PLAINTEXT_BYTES + 1)], [PEER, '\ud800'], [PEER, 'x', 'y']]) {
      expect(await prepare('nip44Encrypt', ...args), String(args.length)).toEqual({ ok: false, reason: 'bad-arguments' })
    }
    expect(await prepare('nip44Decrypt', PEER, 'not a payload')).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await prepare('nip04Encrypt', PEER, 'x')).toEqual({ ok: false, reason: 'unsupported-operation' })
    expect(await call('prepare', 'NOSTR_0_1', operation('getPublicKey'), FROM, null, null)).toEqual({ ok: false, reason: 'unsupported-operation' })
    expect(await call('prepare', 'NOSTR_0_1', operation('signEvent', event(1)), FROM, null, 'me')).toEqual({ ok: false, reason: 'bad-arguments' })
  })
})

describe('the answer of a cipher call', () => {
  const sealed = encrypt(bytes('x'), conversationKey(KEY, hexToBytes(PEER)))

  it('is the text of what the Account sealed or opened', async () => {
    const encrypted = await finish('nip44Encrypt', sealed)
    expect(decodePlain(encrypted['result'] as string, 262_144)).toBe(new TextDecoder().decode(sealed))
    const opened = await finish('nip44Decrypt', decrypt(sealed, conversationKey(KEY, hexToBytes(PEER))))
    expect(decodePlain(opened['result'] as string, 262_144)).toBe('x')
  })

  it('is bad-signature for a result that is not in the shape its direction defines', async () => {
    const unversioned = bytes(`B${new TextDecoder().decode(sealed).slice(1)}`)
    for (const answer of [bytes('hello'), bytes('A'.repeat(132)), unversioned, sealed.subarray(0, 100), new Uint8Array()]) {
      expect(await finish('nip44Encrypt', answer)).toEqual({ ok: false, reason: 'bad-signature' })
    }
    for (const answer of [new Uint8Array(), Uint8Array.of(0xff, 0xfe), new Uint8Array(MAX_PLAINTEXT_BYTES + 1).fill(97)]) {
      expect(await finish('nip44Decrypt', answer)).toEqual({ ok: false, reason: 'bad-signature' })
    }
  })
})

describe('the risk and the cautions of an event', () => {
  it('rates a note Low, an unlisted kind Medium, and what changes who the key is High', async () => {
    expect(await riskOf(1)).toBe('low')
    expect(await riskOf(12_345)).toBe('medium')
    expect(await riskOf(0)).toBe('high')
    expect(await riskOf(1, [['delegation', 'a', 'b', 'c']])).toBe('high')
  })

  it('cautions of a delegation and of what a login lets its holder do, with the whole text kept', async () => {
    const tags = [['u', 'https://api.example/x'], ['method', 'GET'], ['delegation', 'a', 'b', 'c']]
    const { request } = await prepare('signEvent', event(27_235, tags))
    const facts = (await read(request))['facts'] as { rows: { label: string, value: string }[], chips: { kind: string, text: string }[] }
    expect(facts.chips).toEqual([
      { kind: 'caution', text: 'It lets whoever receives it act as this key for the web reque...' },
      { kind: 'caution', text: 'It lets another key sign for this key' }
    ])
    expect(facts.rows[0]).toEqual({ label: 'Warning', value: 'It lets whoever receives it act as this key for the web request named next' })
    expect(((await call('read', 'NOSTR_0_1', request))['facts'] as { chips: unknown[] }).chips).toEqual([])
  })

  it('says a delegation once: as the chip alone, not again among the details', async () => {
    const { request } = await prepare('signEvent', event(1, [['delegation', 'a', 'b', 'c']]))
    const facts = (await read(request))['facts'] as { headline: string, rows: { value: string }[], chips: { text: string }[] }
    const said = [facts.headline, ...facts.rows.map((row) => row.value), ...facts.chips.map((chip) => chip.text)].join(' ')
    expect(said.match(/lets another key sign/g)).toHaveLength(1)
  })

  it('cautions of nothing for a note, which warns of nothing', async () => {
    const { request } = await prepare('signEvent', event(1))
    expect(((await read(request))['facts'] as { chips: unknown[] }).chips).toEqual([])
  })

  it('rates nothing for bytes that are not of the type named', async () => {
    const { request } = await prepare('signEvent', event(1))
    const cipher = (await prepare('nip44Encrypt', PEER, 'x'))['request'] as Record<string, unknown>
    for (const wrong of [{ ...request as object, payloadType: 'nip44-v2' }, { ...cipher, payloadType: 'nostr-event' }, { ...request as object, payloadType: 'eth-transaction' }]) {
      expect(await read(wrong)).toEqual({ ok: false, reason: 'bad-arguments' })
    }
  })
})
