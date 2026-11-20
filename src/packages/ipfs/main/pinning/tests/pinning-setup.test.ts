import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startFixturePinningService } from '../../../../../../test/apps/pinning-service/service.mjs'
import { createFakeKeyring } from '../../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../../main/standards/model-providers/credential-vault.js'
import { createPinningConnection } from '../pinning-connection.js'
import { createPinningSetup } from '../pinning-setup.js'
import { PinningStats } from '../pinning-stats.js'

type Service = Awaited<ReturnType<typeof startFixturePinningService>>
let service: Service
let lines: string[]
let stats: PinningStats
let connection: ReturnType<typeof createPinningConnection>

beforeEach(async () => {
  service = await startFixturePinningService()
  lines = []
  stats = new PinningStats((line) => { lines.push(line) }, () => true)
  connection = createPinningConnection({ vault: createCredentialVault({ path: join(mkdtempSync(join(tmpdir(), 'orivon-pinning-')), 'c.json'), storage: createFakeKeyring() }) })
})
afterEach(async () => { await service.close() })

const setup = (): ReturnType<typeof createPinningSetup> => createPinningSetup({ connection, fetchFor: () => fetch, stats })

describe('connecting a service', () => {
  it('asks the service whether it takes the token, and keeps the connection only when it does', async () => {
    const answer = await setup().connect({ url: `${service.url}/`, gateway: '', token: service.token })
    expect(answer).toEqual({ ok: true, view: { set: true, host: expect.stringContaining('127.0.0.1'), persistent: true } })
    expect(service.requests.map((request) => `${request.method} ${request.path}`)).toEqual(['GET /pins'])
    expect((await connection.get())?.token).toBe(service.token)
    expect(lines).toEqual(['[ipfs-pinning] setup: kept'])
  })

  it('keeps nothing and names the token as the problem when the service does not accept it', async () => {
    const answer = await setup().connect({ url: service.url, gateway: '', token: 'a-token-the-service-never-made' })
    expect(answer).toEqual({ ok: false, field: 'token', reason: 'the service did not accept the token' })
    expect(await connection.get()).toBeUndefined()
    expect(lines).toEqual(['[ipfs-pinning] setup: token'])
  })

  it('does not ask a service anything for an address, a gateway or a token that is not well formed', async () => {
    const wrong = [
      [{ url: 'pins.test', gateway: '', token: service.token }, 'address'],
      [{ url: service.url, gateway: 'ftp://gw.test', token: service.token }, 'gateway'],
      [{ url: service.url, gateway: '', token: 'two words here' }, 'token']
    ] as const
    for (const [input, field] of wrong) expect(await setup().connect(input)).toMatchObject({ ok: false, field })
    expect(service.requests).toEqual([])
    expect(lines).toEqual(['[ipfs-pinning] setup: bad-address', '[ipfs-pinning] setup: bad-gateway', '[ipfs-pinning] setup: bad-token'])
  })

  it('says a page that is not a pinning service is not one, and keeps nothing', async () => {
    service.behave('broken')
    const answer = await setup().connect({ url: service.url, gateway: '', token: service.token })
    expect(answer).toMatchObject({ ok: false, field: 'service', reason: 'this is not how a pinning service answers' })
    expect(await connection.get()).toBeUndefined()
  })

  it('replaces the connection it had, and the old token is gone', async () => {
    await setup().connect({ url: service.url, gateway: '', token: service.token })
    const other = await startFixturePinningService({ token: 'second-fixture-token-9876543210' })
    try {
      await setup().connect({ url: other.url, gateway: service.url, token: other.token })
      expect(await connection.get()).toMatchObject({ url: other.url, gateway: service.url, token: other.token })
    } finally {
      await other.close()
    }
  })
})

describe('the answers', () => {
  it('never hold the token, in the reply, the view or the log', async () => {
    const replies = [
      await setup().connect({ url: service.url, gateway: '', token: service.token }),
      await setup().view(),
      await setup().connect({ url: service.url, gateway: '', token: `${service.token}x` }),
      await setup().forget()
    ]
    expect(JSON.stringify(replies)).not.toContain(service.token)
    expect(lines.join('\n')).not.toContain(service.token)
    expect(JSON.stringify(stats.reading())).not.toContain(service.token)
  })

  it('forgets the connection and says so', async () => {
    await setup().connect({ url: service.url, gateway: '', token: service.token })
    expect(await setup().forget()).toEqual({ ok: true, view: { set: false, persistent: true } })
    expect(await connection.get()).toBeUndefined()
    expect(stats.reading().setups).toMatchObject({ kept: 1, forgotten: 1 })
  })
})
