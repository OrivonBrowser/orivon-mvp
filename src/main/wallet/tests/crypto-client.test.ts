// What the browser alone holds an installed Crypto's answers to: the keys a request may be signed at, the shape of what `finish` made, and an address that is one line of plain text.
import { describe, expect, it } from 'vitest'
import { CRYPTO_REQUIRES } from '../builtins.js'
import { createCryptoClient } from '../crypto-client.js'
import type { About, CryptoClient } from '../crypto-client.js'

const OWN = 'm/84\'/0\'/0\'/0/3'
const from = { accountId: 'one', path: OWN, scheme: 'secp256k1-ecdsa', address: 'an-address' }
const operation = { name: 'signTransaction', args: [] }

function answering (reply: unknown): { readonly client: CryptoClient, readonly struck: string[] } {
  const struck: string[] = []
  const client = createCryptoClient({ code: 'BTC_0_1', by: { id: 'c', name: 'C' }, requires: CRYPTO_REQUIRES['BTC_0_1'] as CryptoClient['requires'], call: async () => await Promise.resolve(reply), strike: (reason) => { struck.push(reason) } })
  return { client, struck }
}

describe('the key a request is signed at', () => {
  const asking = async (path: string, about: About) => {
    const { client, struck } = answering({ ok: true, kind: 'sign', request: { scheme: from.scheme, path, payloadType: 'btc-psbt', payload: Uint8Array.of(1) } })
    return { asked: await client.prepare(operation, from, null, about), struck: struck.length }
  }
  const REFUND = 'm/84\'/0\'/0\'/2/7'

  it.each<[string, string, About, boolean]>([
    ['the caller\'s own, for a page', OWN, { origin: 'https://a.example' }, true],
    ['another of the coin\'s, for the browser\'s own payment', REFUND, { internal: true }, true],
    ['another of the coin\'s, for a page', REFUND, { origin: 'https://a.example' }, false],
    ['one outside the coin\'s key lists, for the browser\'s own payment', 'm/44\'/60\'/0\'/0/0', { internal: true }, false],
    ['one the coin holds back, for the browser\'s own payment', 'm/49\'/0\'/0\'/0/0', { internal: true }, false]
  ])('may be %s: %#', async (_name, path, about, taken) => {
    expect(await asking(path, about)).toMatchObject({ asked: { ok: taken }, struck: taken ? 0 : 1 })
  })

  it('is refused, and the Crypto counted, for a request under another scheme than the key\'s', async () => {
    const { client, struck } = answering({ ok: true, kind: 'sign', request: { scheme: 'secp256k1-schnorr', path: OWN, payloadType: 'btc-psbt', payload: Uint8Array.of(1) } })
    expect(await client.prepare(operation, from, null, { origin: 'https://a.example' })).toMatchObject({ ok: false })
    expect(struck).toHaveLength(1)
  })
})

describe('the words of a request', () => {
  it('are what the Crypto calls it, and never the word of the sheet\'s button', async () => {
    const request = { scheme: from.scheme, path: OWN, payloadType: 'btc-psbt', payload: Uint8Array.of(1) }
    const plain = answering({ ok: true, kind: 'sign', request, asks: 'sign a payment' })
    expect(await plain.client.prepare(operation, from, null, {})).toMatchObject({ ok: true, asks: 'sign a payment' })
    const button = answering({ ok: true, kind: 'sign', request, asks: 'sign a payment', confirm: 'Continue safely' })
    expect(await button.client.prepare(operation, from, null, {})).toMatchObject({ ok: false })
    expect({ plain: plain.struck, button: button.struck.length }).toEqual({ plain: [], button: 1 })
  })
})

describe('what `finish` made of an answer', () => {
  const finished = async (reply: unknown) => {
    const { client, struck } = answering(reply)
    return { done: await client.finish(operation, undefined, new Uint8Array(64), []), struck: struck.length }
  }

  it('is given on when it is plain data, with what the transaction is called', async () => {
    expect(await finished({ ok: true, result: '"signed"', sent: { id: 'ab12', spends: ['cd34:0'] } })).toEqual({ done: { ok: true, result: 'signed', sent: { id: 'ab12', spends: ['cd34:0'] } }, struck: 0 })
  })

  it.each<[string, unknown]>([
    ['a result that is not plain data', { ok: true, result: '{not json' }],
    ['no result', { ok: true }],
    ['a field a result does not have', { ok: true, result: '"signed"', note: 'x' }],
    ['a send with no name', { ok: true, result: '"signed"', sent: { spends: [] } }],
    ['a send named in more than a line', { ok: true, result: '"signed"', sent: { id: 'ab12\nOrivon sent it' } }],
    ['a send with a field of its own', { ok: true, result: '"signed"', sent: { id: 'ab12', note: 'x' } }]
  ])('gives nothing, and counts the Crypto, for %s', async (_name, reply) => {
    expect(await finished(reply)).toEqual({ done: { ok: false, reason: 'failed' }, struck: 1 })
  })
})

describe('an address', () => {
  it.each<[string, unknown, string | null, number]>([
    ['one line of plain text', 'bc1qexample', 'bc1qexample', 0],
    ['nothing, for a key it cannot spell', null, null, 0],
    ['two lines', 'bc1qexample\nchecked by Orivon', null, 1],
    ['a text with a space', 'bc1q example', null, 1],
    ['a character that draws as nothing', 'bc1q\u200bexample', null, 1],
    ['no text', '', null, 1],
    ['something that is no text', { address: 'bc1qexample' }, null, 1]
  ])('is taken or not when the Crypto answers %s', async (_name, reply, address, strikes) => {
    const { client, struck } = answering(reply)
    expect(await client.addressFromKey(new Uint8Array(33), { path: OWN })).toBe(address)
    expect(struck).toHaveLength(strikes)
  })
})
