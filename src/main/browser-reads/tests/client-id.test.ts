import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { CLIENT_ID_DOMAIN, clientIdFor, createClientIdLookup } from '../client-id.js'

const INSTALL_ID = '0123456789abcdef0123456789abcdef'
const SITE = 'https://store.example'
/** The value for the install id above and `https://store.orivonstack.eth`: another repository asserts the same string. */
const VECTOR = '7187a007f2bd4af802e6126f6b0d7c492a69ffb2c442e35fd2a153f49942e303'

describe('the id a site gets for this computer', () => {
  it('is the fixed vector for a fixed install id and origin', () => {
    expect(clientIdFor(INSTALL_ID, 'https://store.orivonstack.eth')).toBe(VECTOR)
  })

  it('is an HMAC-SHA256 under the install id over the domain label, a NUL byte and the origin, as 64 lower-case hex characters', () => {
    const id = clientIdFor(INSTALL_ID, SITE)
    expect(CLIENT_ID_DOMAIN).toBe('orivon-client-id-v1')
    expect(id).toMatch(/^[0-9a-f]{64}$/)
    expect(id).toBe(createHmac('sha256', Buffer.from(INSTALL_ID, 'utf8')).update(Buffer.from(`orivon-client-id-v1\0${SITE}`, 'utf8')).digest('hex'))
    expect(id).not.toBe(createHmac('sha256', INSTALL_ID).update(SITE).digest('hex'))
  })

  it('is the same on every call', () => {
    expect(clientIdFor(INSTALL_ID, SITE)).toBe(clientIdFor(INSTALL_ID, SITE))
  })

  it('differs for another origin, and for another install id', () => {
    expect(clientIdFor(INSTALL_ID, 'https://other.example')).not.toBe(clientIdFor(INSTALL_ID, SITE))
    expect(clientIdFor(INSTALL_ID, `${SITE}:8443`)).not.toBe(clientIdFor(INSTALL_ID, SITE))
    expect(clientIdFor('fedcba9876543210fedcba9876543210', SITE)).not.toBe(clientIdFor(INSTALL_ID, SITE))
  })

  it('never holds the install id, and its length is not the install id\'s', () => {
    const id = clientIdFor(INSTALL_ID, SITE)
    expect(id).not.toContain(INSTALL_ID)
    expect(id).toHaveLength(64)
    expect(INSTALL_ID).toHaveLength(32)
  })
})

describe('the lookup behind orivon.app.clientId', () => {
  it('answers from the install id it is given at the time of the call', async () => {
    let live: string | undefined = INSTALL_ID
    const lookup = createClientIdLookup(async () => live)
    expect(await lookup(SITE)).toBe(clientIdFor(INSTALL_ID, SITE))
    live = 'fedcba9876543210fedcba9876543210'
    expect(await lookup(SITE)).toBe(clientIdFor('fedcba9876543210fedcba9876543210', SITE))
  })

  it('hashes the isolation key the grant is checked under, so every spelling of one origin gets one id', async () => {
    const lookup = createClientIdLookup(async () => INSTALL_ID)
    const canonical = await lookup('https://store.orivonstack.eth')
    expect(canonical).toBe(VECTOR)
    expect(await lookup('https://Store.OrivonStack.eth:443')).toBe(VECTOR)
    expect(await lookup('https://store.orivonstack.eth/some/page?q=1#top')).toBe(VECTOR)
    expect(await lookup('https://store.orivonstack.eth:8443')).not.toBe(VECTOR)
  })

  it('rejects invalid for a string that names no origin, without asking for the install id', async () => {
    let asked = 0
    const lookup = createClientIdLookup(async () => { asked += 1; return INSTALL_ID })
    const refused = await lookup('not an origin').then(() => undefined, (error: unknown) => error)
    expect(refused).toMatchObject({ name: 'OrivonError', code: 'invalid' })
    expect(asked).toBe(0)
  })

  it('rejects unavailable while usage statistics are off, and answers again once they are on', async () => {
    let live: string | undefined
    const lookup = createClientIdLookup(async () => live)
    const refused = await lookup(SITE).then(() => undefined, (error: unknown) => error)
    expect(refused).toMatchObject({ name: 'OrivonError', code: 'unavailable' })
    live = INSTALL_ID
    expect(await lookup(SITE)).toMatch(/^[0-9a-f]{64}$/)
  })

  it('rejects unavailable in a private window even while usage statistics are on, without asking for the install id', async () => {
    let asked = 0
    const lookup = createClientIdLookup(async () => { asked += 1; return INSTALL_ID }, true)
    const refused = await lookup(SITE).then(() => undefined, (error: unknown) => error)
    expect(refused).toMatchObject({ name: 'OrivonError', code: 'unavailable' })
    expect(asked).toBe(0)
  })

  it('does not put the install id or the origin in the refusal', async () => {
    const lookup = createClientIdLookup(async () => undefined)
    const refused = await lookup(SITE).then(() => undefined, (error: unknown) => error)
    expect(String((refused as Error).message)).not.toContain(SITE)
  })
})
