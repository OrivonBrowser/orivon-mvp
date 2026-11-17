import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { clientIdFor, createClientIdLookup } from '../client-id.js'

const INSTALL_ID = '0123456789abcdef0123456789abcdef'
const SITE = 'https://store.example'

describe('the id a site gets for this browser', () => {
  it('is an HMAC-SHA256 of the origin under the install id, as 64 lower-case hex characters', () => {
    const id = clientIdFor(INSTALL_ID, SITE)
    expect(id).toMatch(/^[0-9a-f]{64}$/)
    expect(id).toBe(createHmac('sha256', INSTALL_ID).update(SITE).digest('hex'))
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

  it('rejects unavailable while usage statistics are off, and answers again once they are on', async () => {
    let live: string | undefined
    const lookup = createClientIdLookup(async () => live)
    const refused = await lookup(SITE).then(() => undefined, (error: unknown) => error)
    expect(refused).toMatchObject({ name: 'OrivonError', code: 'unavailable' })
    live = INSTALL_ID
    expect(await lookup(SITE)).toMatch(/^[0-9a-f]{64}$/)
  })

  it('does not put the install id or the origin in the refusal', async () => {
    const lookup = createClientIdLookup(async () => undefined)
    const refused = await lookup(SITE).then(() => undefined, (error: unknown) => error)
    expect(String((refused as Error).message)).not.toContain(SITE)
  })
})
