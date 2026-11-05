import { describe, expect, it } from 'vitest'
import { MAX_SIGN_PAYLOAD_BYTES, isFromSigner, isToSigner } from '../protocol.js'

const ENTROPY = '00'.repeat(16)
const get = { kind: 'get-key', scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0' }
const sign = { kind: 'sign', scheme: 'secp256k1-ecdsa', path: 'm/9\'', payloadType: 'digest-ecdsa', payload: new Uint8Array(32), context: { chain: 'eip155:1' } }
// A list with a hole: `.every` and `.some` skip it, and the Account's spread turns it into `undefined`.
const sparse: number[] = []
sparse[1] = 1
const cipher = { kind: 'nip44', direction: 'encrypt', path: 'm/44\'/1237\'/0\'/0/0', peerPublicKey: new Uint8Array(32), payload: new Uint8Array(3) }

describe('what the signer acts on', () => {
  it.each([
    ['start', { type: 'start', config: {} }],
    ['lock', { type: 'lock' }],
    ['unlock', { type: 'unlock', id: 0, accountId: 'a', entropyHex: ENTROPY }],
    ['unlock with 24 words of entropy', { type: 'unlock', id: 1, accountId: 'a', entropyHex: 'ab'.repeat(32) }],
    ['get-key', { type: 'request', id: 2, accountId: 'a', job: get }],
    ['sign', { type: 'request', id: 3, accountId: 'a', job: sign }],
    ['sign with no context words', { type: 'request', id: 3, accountId: 'a', job: { ...sign, context: {} } }],
    ['sign naming own indexes', { type: 'request', id: 3, accountId: 'a', job: { ...sign, ownIndexes: [1, 2 ** 31 - 1] } }],
    ['sign naming none', { type: 'request', id: 3, accountId: 'a', job: { ...sign, ownIndexes: [] } }],
    ['nip44', { type: 'request', id: 4, accountId: 'a', job: cipher }]
  ])('accepts %s', (_name, message) => {
    expect(isToSigner(message)).toBe(true)
  })

  it.each([
    ['not an object', 'unlock'],
    ['null', null],
    ['an unknown type', { type: 'exec' }],
    ['entropy that is not a BIP-39 size', { type: 'unlock', id: 1, accountId: 'a', entropyHex: '00'.repeat(15) }],
    ['entropy in capitals', { type: 'unlock', id: 1, accountId: 'a', entropyHex: 'AB'.repeat(16) }],
    ['a phrase in place of entropy', { type: 'unlock', id: 1, accountId: 'a', entropyHex: 'test test test' }],
    ['a negative id', { type: 'unlock', id: -1, accountId: 'a', entropyHex: ENTROPY }],
    ['a fractional id', { type: 'request', id: 1.5, accountId: 'a', job: get }],
    ['an empty account id', { type: 'request', id: 1, accountId: '', job: get }],
    ['an account id of 65 characters', { type: 'request', id: 1, accountId: 'a'.repeat(65), job: get }],
    ['an unknown job kind', { type: 'request', id: 1, accountId: 'a', job: { kind: 'export' } }],
    ['a payload over the cap', { type: 'request', id: 1, accountId: 'a', job: { ...sign, payload: new Uint8Array(MAX_SIGN_PAYLOAD_BYTES + 1) } }],
    ['a payload that is a string', { type: 'request', id: 1, accountId: 'a', job: { ...sign, payload: 'abcd' } }],
    ['a context word of its own', { type: 'request', id: 1, accountId: 'a', job: { ...sign, context: { secret: 'x' } } }],
    ['own indexes that are not a list', { type: 'request', id: 1, accountId: 'a', job: { ...sign, ownIndexes: 7 } }],
    ['an own index below zero', { type: 'request', id: 1, accountId: 'a', job: { ...sign, ownIndexes: [-1] } }],
    ['an own index that is a fraction', { type: 'request', id: 1, accountId: 'a', job: { ...sign, ownIndexes: [0.5] } }],
    ['an own index in the hardened range', { type: 'request', id: 1, accountId: 'a', job: { ...sign, ownIndexes: [2 ** 31] } }],
    ['an own index that is text', { type: 'request', id: 1, accountId: 'a', job: { ...sign, ownIndexes: ['1'] } }],
    ['own indexes with a hole in the list', { type: 'request', id: 1, accountId: 'a', job: { ...sign, ownIndexes: sparse } }],
    ['own indexes whose first place is empty', { type: 'request', id: 1, accountId: 'a', job: { ...sign, ownIndexes: new Array<number>(3) } }],
    ['101 own indexes', { type: 'request', id: 1, accountId: 'a', job: { ...sign, ownIndexes: Array.from({ length: 101 }, (_, at) => at) } }],
    ['a context word that is not text', { type: 'request', id: 1, accountId: 'a', job: { ...sign, context: { chain: 1 } } }],
    ['a cipher direction of another word', { type: 'request', id: 1, accountId: 'a', job: { ...cipher, direction: 'both' } }],
    ['a peer key over 64 bytes', { type: 'request', id: 1, accountId: 'a', job: { ...cipher, peerPublicKey: new Uint8Array(65) } }],
    ['a path of 1025 characters', { type: 'request', id: 1, accountId: 'a', job: { ...get, path: 'm'.repeat(1025) } }]
  ])('drops %s', (_name, message) => {
    expect(isToSigner(message)).toBe(false)
  })
})

describe('what the main process accepts from the signer', () => {
  it.each([
    ['ready', { type: 'ready', sealed: true }],
    ['an unlock reply', { type: 'reply', id: 1, ok: true, result: { kind: 'unlock' } }],
    ['a key', { type: 'reply', id: 1, ok: true, result: { kind: 'get-key', publicKey: new Uint8Array(33) } }],
    ['a signature', { type: 'reply', id: 1, ok: true, result: { kind: 'sign', signature: new Uint8Array(65) } }],
    ['a cipher output', { type: 'reply', id: 1, ok: true, result: { kind: 'nip44', direction: 'decrypt', output: new Uint8Array(10) } }],
    ['a refusal', { type: 'reply', id: 1, ok: false, reason: 'locked' }],
    ['a refusal with a detail word', { type: 'reply', id: 1, ok: false, reason: 'failed', detail: 'bad-public-key' }]
  ])('accepts %s', (_name, message) => {
    expect(isFromSigner(message)).toBe(true)
  })

  it.each([
    ['ready without the seal answer', { type: 'ready' }],
    ['a reply with no id', { type: 'reply', ok: true, result: { kind: 'unlock' } }],
    ['a result of an unknown kind', { type: 'reply', id: 1, ok: true, result: { kind: 'export-seed', seed: new Uint8Array(64) } }],
    ['a key of 34 bytes', { type: 'reply', id: 1, ok: true, result: { kind: 'get-key', publicKey: new Uint8Array(34) } }],
    ['a refusal of a reason the signer does not give', { type: 'reply', id: 1, ok: false, reason: 'user-rejected' }],
    ['a detail that is not text', { type: 'reply', id: 1, ok: false, reason: 'failed', detail: 5 }],
    ['an ok that is not a boolean', { type: 'reply', id: 1, ok: 'yes' }],
    ['a string', 'ready']
  ])('refuses %s', (_name, message) => {
    expect(isFromSigner(message)).toBe(false)
  })
})
