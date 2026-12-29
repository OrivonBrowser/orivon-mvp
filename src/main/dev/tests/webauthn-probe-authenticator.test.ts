import { createHash, createPublicKey, verify } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { encodeCbor, readProbeRequest, resolveRpId, WebauthnProbeAuthenticator } from '../webauthn-probe-authenticator.js'
import type { ProbeAnswer, ProbeRequest } from '../webauthn-probe-authenticator.js'

const ORIGIN = 'https://rp.example'
const CHALLENGE = Buffer.from('a challenge of some bytes').toString('base64url')
const USER_ID = Buffer.from('user-1').toString('base64url')
const sha256 = (data: Buffer | string): Buffer => createHash('sha256').update(data).digest()

const create = (extra: Record<string, unknown> = {}, id = 'r1'): ProbeRequest => ({
  kind: 'create', requestId: id,
  payload: JSON.stringify({ publicKey: { challenge: CHALLENGE, rp: { id: 'rp.example', name: 'RP' }, user: { id: USER_ID, name: 'alice' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], ...extra } })
})
const get = (extra: Record<string, unknown> = {}, mediation?: string, id = 'g1'): ProbeRequest => ({
  kind: 'get', requestId: id, payload: JSON.stringify({ mediation, publicKey: { challenge: CHALLENGE, rpId: 'rp.example', ...extra } })
})

function value (answer: ProbeAnswer): Record<string, string> {
  if (!answer.ok) throw new Error(`refused: ${answer.name} ${answer.message}`)
  return answer.value as Record<string, string>
}

describe('encodeCbor', () => {
  it('writes the smallest head for integers, byte strings, text and maps, in the order given', () => {
    expect(encodeCbor(new Map<number, number>([[1, 2], [3, -7], [-1, 1]])).toString('hex')).toBe('a3010203262001')
    expect(encodeCbor(Buffer.alloc(32)).subarray(0, 2).toString('hex')).toBe('5820')
    expect(encodeCbor(new Map<string, string>([['fmt', 'none']])).toString('hex')).toBe('a163666d74646e6f6e65')
    expect(encodeCbor(300).toString('hex')).toBe('19012c')
  })
})

describe('resolveRpId', () => {
  it('takes the host, or a suffix of it that the request names', () => {
    expect(resolveRpId('https://login.rp.example', undefined)).toBe('login.rp.example')
    expect(resolveRpId('https://login.rp.example', 'rp.example')).toBe('rp.example')
    expect(resolveRpId('http://localhost:3000', undefined)).toBe('localhost')
  })

  it.each([
    ['https://rp.example', 'other.example'],
    ['https://rp.example', 'example.org'],
    ['https://a.co.uk', 'co.uk'],
    ['http://rp.example', undefined],
    ['https://127.0.0.1', undefined],
    ['http://127.0.0.1:3000', undefined],
    ['https://[::1]', undefined],
    ['null', undefined]
  ])('refuses %s asking for %s', (origin, requested) => {
    expect(() => resolveRpId(origin, requested)).toThrow()
  })
})

describe('readProbeRequest', () => {
  it('accepts the three kinds and refuses anything else or anything oversized', () => {
    expect(readProbeRequest({ kind: 'cancel', requestId: 'x', payload: '' })).toEqual({ kind: 'cancel', requestId: 'x', payload: '' })
    expect(readProbeRequest({ kind: 'sign', requestId: 'x', payload: '' })).toBeNull()
    expect(readProbeRequest({ kind: 'get', requestId: '', payload: '' })).toBeNull()
    expect(readProbeRequest({ kind: 'get', requestId: 'x', payload: 'a'.repeat(70_000) })).toBeNull()
    expect(readProbeRequest(null)).toBeNull()
    expect(readProbeRequest('create')).toBeNull()
  })
})

describe('registration', () => {
  it('answers with attestation none, the rpIdHash, the three flags and a credential that signs for the key it published', async () => {
    const authenticator = new WebauthnProbeAuthenticator()
    const created = value(await authenticator.handle(ORIGIN, create()))
    const authData = Buffer.from(created['authenticatorData'] as string, 'base64url')

    expect(authData.subarray(0, 32)).toEqual(sha256('rp.example'))
    expect(authData[32]).toBe(0x45)
    expect(authData.readUInt32BE(33)).toBe(0)
    const idLength = authData.readUInt16BE(53)
    expect(authData.subarray(55, 55 + idLength).toString('base64url')).toBe(created['id'])
    expect(JSON.parse(Buffer.from(created['clientDataJSON'] as string, 'base64url').toString())).toEqual({ type: 'webauthn.create', challenge: CHALLENGE, origin: ORIGIN, crossOrigin: false })
    expect(Buffer.from(created['attestationObject'] as string, 'base64url').toString('hex')).toContain(Buffer.from('none').toString('hex'))
    expect(created['publicKeyAlgorithm']).toBe(-7)
    expect(authenticator.list()).toEqual([{ id: created['id'], rpId: 'rp.example', userName: 'alice', signCount: 0 }])

    const signed = value(await authenticator.handle(ORIGIN, get()))
    const data = Buffer.from(signed['authenticatorData'] as string, 'base64url')
    const key = createPublicKey({ key: Buffer.from(created['publicKey'] as string, 'base64url'), format: 'der', type: 'spki' })
    const message = Buffer.concat([data, sha256(Buffer.from(signed['clientDataJSON'] as string, 'base64url'))])
    expect(verify('sha256', message, key, Buffer.from(signed['signature'] as string, 'base64url'))).toBe(true)
  })

  it('refuses a request that lists no ES256, a registered credential in its exclude list, and an id that is not a user handle', async () => {
    const authenticator = new WebauthnProbeAuthenticator()
    const first = value(await authenticator.handle(ORIGIN, create()))

    expect(await authenticator.handle(ORIGIN, create({ pubKeyCredParams: [{ type: 'public-key', alg: -257 }] }))).toMatchObject({ ok: false, name: 'NotSupportedError' })
    expect(await authenticator.handle(ORIGIN, create({ excludeCredentials: [{ type: 'public-key', id: first['id'] }] }))).toMatchObject({ ok: false, name: 'InvalidStateError' })
    expect(await authenticator.handle(ORIGIN, create({ user: { id: '', name: 'x' } }))).toMatchObject({ ok: false, name: 'TypeError' })
    expect(await authenticator.handle('http://rp.example', create())).toMatchObject({ ok: false, name: 'SecurityError' })
    expect(authenticator.list()).toHaveLength(1)
  })
})

describe('sign-in', () => {
  it('counts up on every assertion and returns the user handle and how many passkeys it could have offered', async () => {
    const authenticator = new WebauthnProbeAuthenticator()
    value(await authenticator.handle(ORIGIN, create()))
    value(await authenticator.handle(ORIGIN, create({ user: { id: Buffer.from('user-2').toString('base64url'), name: 'bob' } }, 'r2')))

    const first = value(await authenticator.handle(ORIGIN, get()))
    const second = value(await authenticator.handle(ORIGIN, get()))

    expect(Buffer.from(first['userHandle'] as string, 'base64url').toString()).toBe('user-2')
    expect(first['candidates']).toBe(2)
    expect(Buffer.from(first['authenticatorData'] as string, 'base64url').readUInt32BE(33)).toBe(1)
    expect(Buffer.from(second['authenticatorData'] as string, 'base64url').readUInt32BE(33)).toBe(2)
  })

  it('answers with NotAllowedError when no passkey of the site is held, and ignores one of another site', async () => {
    const authenticator = new WebauthnProbeAuthenticator()
    value(await authenticator.handle('https://other.example', { ...create({ rp: { id: 'other.example' } }) }))

    expect(await authenticator.handle(ORIGIN, get())).toMatchObject({ ok: false, name: 'NotAllowedError' })
  })

  it('offers only the credentials an allow list names', async () => {
    const authenticator = new WebauthnProbeAuthenticator()
    const alice = value(await authenticator.handle(ORIGIN, create()))
    value(await authenticator.handle(ORIGIN, create({ user: { id: Buffer.from('user-2').toString('base64url'), name: 'bob' } }, 'r2')))

    const picked = value(await authenticator.handle(ORIGIN, get({ allowCredentials: [{ type: 'public-key', id: alice['id'] }] })))

    expect(picked['id']).toBe(alice['id'])
    expect(picked['candidates']).toBe(1)
  })
})

describe('a conditional request', () => {
  it('waits for the person, then answers the oldest request that has a passkey to offer', async () => {
    const authenticator = new WebauthnProbeAuthenticator()
    const waiting = authenticator.handle(ORIGIN, get({}, 'conditional'))
    let settled = false
    void waiting.then(() => { settled = true })
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(settled).toBe(false)
    expect(authenticator.pendingCount()).toBe(1)
    expect(authenticator.choose()).toBe(false)

    value(await authenticator.handle(ORIGIN, create()))
    expect(authenticator.choose()).toBe(true)
    expect(value(await waiting)['id']).toBe(authenticator.list()[0]?.id)
    expect(authenticator.pendingCount()).toBe(0)
  })

  it('ends with AbortError when the page cancels it', async () => {
    const authenticator = new WebauthnProbeAuthenticator()
    const waiting = authenticator.handle(ORIGIN, get({}, 'conditional', 'c1'))

    expect(await authenticator.handle(ORIGIN, { kind: 'cancel', requestId: 'c1', payload: '' })).toEqual({ ok: true, value: {} })
    expect(await waiting).toMatchObject({ ok: false, name: 'AbortError' })
    expect(authenticator.pendingCount()).toBe(0)
  })

  it('belongs to the tab that made it: another tab cannot cancel it, a repeated id is refused, and leaving ends it', async () => {
    const authenticator = new WebauthnProbeAuthenticator()
    value(await authenticator.handle(ORIGIN, create()))
    const first = authenticator.handle(ORIGIN, get({}, 'conditional', 'c1'), '1')
    const second = authenticator.handle(ORIGIN, get({}, 'conditional', 'c1'), '2')

    expect(authenticator.pendingCount()).toBe(2)
    expect(await authenticator.handle(ORIGIN, get({}, 'conditional', 'c1'), '1')).toMatchObject({ ok: false, name: 'InvalidStateError' })
    await authenticator.handle(ORIGIN, { kind: 'cancel', requestId: 'c1', payload: '' }, '3')
    expect(authenticator.pendingCount()).toBe(2)

    authenticator.dropScope('1')
    expect(await first).toMatchObject({ ok: false, name: 'AbortError' })
    expect(authenticator.pendingCount()).toBe(1)
    expect(authenticator.choose()).toBe(true)
    expect(value(await second)['id']).toBe(authenticator.list()[0]?.id)
  })

  it('can be answered by naming a passkey, and only one that exists', async () => {
    const authenticator = new WebauthnProbeAuthenticator()
    const alice = value(await authenticator.handle(ORIGIN, create()))
    const waiting = authenticator.handle(ORIGIN, get({}, 'conditional'))

    expect(authenticator.choose('unknown')).toBe(false)
    expect(authenticator.choose(alice['id'])).toBe(true)
    expect(value(await waiting)['id']).toBe(alice['id'])
  })
})
