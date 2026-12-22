import { beforeEach, describe, expect, it } from 'vitest'
import { HOST_KEY_ID, createHostIdentity, jwkThumbprintUri } from '../plan-host-id.js'
import { mapStorage, vaultOver } from './plan-support.js'

let storage = mapStorage()
beforeEach(() => { storage = mapStorage() })

const vault = () => vaultOver(storage)

/** The key and the thumbprint RFC 7638 section 3.1 gives; RFC 9278 makes the thumbprint a URI under this prefix. */
const RFC_KEY = {
  kty: 'RSA',
  n: '0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw',
  e: 'AQAB',
  alg: 'RS256',
  kid: '2011-04-29'
}

describe('the identity the browser gives the sign-in', () => {
  it('is the thumbprint URI of the key: the known key gives the known thumbprint, whatever else the key carries', async () => {
    expect(await jwkThumbprintUri(RFC_KEY)).toBe('urn:ietf:params:oauth:jwk-thumbprint:sha-256:NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs')
    expect(await jwkThumbprintUri({ ...RFC_KEY, kid: 'another', use: 'sig' } as JsonWebKey)).toBe(await jwkThumbprintUri(RFC_KEY))
  })

  it('writes the members of an EC key in the canonical order, and has none for a key type or a key it cannot name', async () => {
    expect(await jwkThumbprintUri({ kty: 'EC', crv: 'P-256', x: 'x1', y: 'y1', d: 'secret' })).toBe(await jwkThumbprintUri({ y: 'y1', x: 'x1', kty: 'EC', crv: 'P-256' }))
    expect(await jwkThumbprintUri({ kty: 'EC', crv: 'P-256', x: 'x1' })).toBeUndefined()
    expect(await jwkThumbprintUri({ kty: 'oct', k: 'k' })).toBeUndefined()
  })

  it('is made once and kept in the vault: the same in the next run, and the private half is never in the id', async () => {
    const first = await createHostIdentity(vault()).hostId()
    expect(first.startsWith('urn:ietf:params:oauth:jwk-thumbprint:sha-256:')).toBe(true)
    const second = createHostIdentity(vault())
    expect(await second.hostId()).toBe(first)
    expect(await second.hostId()).toBe(first)
  })

  it('is one identity when two sign-ins ask at the same time, before it is kept', async () => {
    const identity = createHostIdentity(vault())
    const [a, b] = await Promise.all([identity.hostId(), identity.hostId()])
    expect(a).toBe(b)
  })

  it('makes a new key when what the vault holds is not a key, and keeps that one', async () => {
    const kept = vault()
    await kept.put(HOST_KEY_ID, 'not a key')
    const made = await createHostIdentity(kept).hostId()
    expect(made.startsWith('urn:ietf:params:oauth:jwk-thumbprint:sha-256:')).toBe(true)
    expect(await createHostIdentity(kept).hostId()).toBe(made)
  })

  it('differs between browsers', async () => {
    const a = await createHostIdentity(vault()).hostId()
    const b = await createHostIdentity(vaultOver(mapStorage())).hostId()
    expect(a).not.toBe(b)
  })
})
