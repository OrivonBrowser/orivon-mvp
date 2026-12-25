import { describe, expect, it } from 'vitest'
import { memorySecrets, memoryStore } from '../../main/pinning/tests/pinning-rig.test-helpers.js'
import { checkGateway, checkServiceAddress, checkToken, createPinningConnection, parseRecord } from '../pinning-connection.js'

const TOKEN = 'tk_live_8f3a91c2d7e04b65a1f0'

const fresh = (available = true): { store: ReturnType<typeof memoryStore>, open: () => ReturnType<typeof createPinningConnection> } => {
  const store = memoryStore()
  return { store, open: () => createPinningConnection({ secrets: memorySecrets(available), store }) }
}

describe('the address of a service', () => {
  it('is an https address with no name, password or query, and a path is kept without its trailing slash', () => {
    expect(checkServiceAddress('https://api.pinata.cloud/psa/')).toEqual({ ok: true, url: 'https://api.pinata.cloud/psa', local: false })
    expect(checkServiceAddress(' https://api.filebase.io/v1/ipfs ')).toEqual({ ok: true, url: 'https://api.filebase.io/v1/ipfs', local: false })
    for (const bad of ['', 'api.pinata.cloud', 'ftp://x.test/', 'https://u:p@pins.test/', 'https://pins.test/psa?token=x', 'https://pins.test/#x', 'http://pins.test/psa']) {
      expect(checkServiceAddress(bad).ok).toBe(false)
    }
  })

  it('may be a server of this computer or of a home network, over http at that address, which the browser asks the person for at use', () => {
    expect(checkServiceAddress('http://127.0.0.1:9094/')).toEqual({ ok: true, url: 'http://127.0.0.1:9094', local: true })
    expect(checkServiceAddress('http://192.168.1.20:9097/psa')).toMatchObject({ ok: true, local: true })
    expect(checkServiceAddress('http://pins.example.test/')).toMatchObject({ ok: false })
  })

  it('is never https at an address of this computer or a home network, which the page has no way to reach with TLS', () => {
    expect(checkServiceAddress('https://127.0.0.1:9094/').ok).toBe(false)
    expect(checkServiceAddress('https://192.168.1.20/').ok).toBe(false)
  })

  it('has a gateway that is optional and held to the same rules', () => {
    expect(checkGateway('')).toEqual({ ok: true, url: undefined })
    expect(checkGateway('https://ipfs.filebase.io/')).toEqual({ ok: true, url: 'https://ipfs.filebase.io', local: false })
    expect(checkGateway('https://u:p@gw.test/').ok).toBe(false)
  })
})

describe('the token', () => {
  it('is one run of visible characters that fits a header', () => {
    expect(checkToken(`  ${TOKEN}\n`)).toEqual({ ok: true, token: TOKEN })
    for (const bad of ['', 'short', 'has a space in it 1234', `${TOKEN}\r\nx: y`, 'é'.repeat(20), 'x'.repeat(4097)]) expect(checkToken(bad).ok).toBe(false)
  })
})

describe('the connection', () => {
  it('keeps the address, the gateway and the token as one sealed record, and the storage shows none of them', async () => {
    const { store, open } = fresh()
    const connection = open()
    expect(await connection.get()).toBeUndefined()
    expect(await connection.put({ url: 'https://api.pinata.cloud/psa', gateway: 'https://gw.pinata.test', token: TOKEN })).toBe(true)
    const kept = atob(store.value() ?? '')
    for (const secret of [TOKEN, 'pinata', 'gw.pinata.test']) expect(kept).not.toContain(secret)
    expect(await open().get()).toEqual({ url: 'https://api.pinata.cloud/psa', gateway: 'https://gw.pinata.test', token: TOKEN })
    expect(await open().view()).toEqual({ set: true, host: 'api.pinata.cloud', gatewayHost: 'gw.pinata.test', persistent: true })
    expect(JSON.stringify(await open().view())).not.toContain(TOKEN)
  })

  it('is replaced whole by the next, and gone when forgotten, from storage as well', async () => {
    const { store, open } = fresh()
    const connection = open()
    await connection.put({ url: 'https://one.test/psa', token: TOKEN })
    await connection.put({ url: 'https://two.test/psa', token: `${TOKEN}2` })
    expect(await connection.get()).toMatchObject({ url: 'https://two.test/psa', token: `${TOKEN}2` })
    expect((await connection.get())?.gateway).toBeUndefined()
    await connection.forget()
    expect(await connection.get()).toBeUndefined()
    expect(await open().get()).toBeUndefined()
    expect(store.value()).toBeNull()
    expect(await connection.view()).toEqual({ set: false, persistent: true })
  })

  it('reads nothing from a record that is not one it wrote, rather than using half of it', () => {
    for (const bad of ['not json', JSON.stringify({ v: 2, url: 'https://a.test', token: TOKEN }), JSON.stringify({ v: 1, url: 'https://u:p@a.test', token: TOKEN }), JSON.stringify({ v: 1, url: 'https://a.test', token: 'short' }), JSON.stringify({ v: 1, url: 'https://a.test', gateway: 'ftp://g.test', token: TOKEN }), JSON.stringify({ v: 1, url: 'https://a.test/', token: TOKEN })]) {
      expect(parseRecord(bad), bad).toBeUndefined()
    }
    expect(parseRecord(JSON.stringify({ v: 1, url: 'https://a.test', token: TOKEN }))).toEqual({ url: 'https://a.test', token: TOKEN })
  })

  it('lives in memory for this run when no keyring seals it, keeps nothing in storage, and says so', async () => {
    const { store, open } = fresh(false)
    const connection = open()
    expect(await connection.put({ url: 'https://one.test/psa', token: TOKEN })).toBe(true)
    expect(store.value()).toBeNull()
    expect(await connection.view()).toMatchObject({ set: true, persistent: false })
    expect(await connection.get()).toMatchObject({ token: TOKEN })
    expect(await open().get()).toBeUndefined()
  })

  it('takes in the record an earlier version kept in the browser\'s vault, seals it, and refuses one it cannot use', async () => {
    const { store, open } = fresh()
    const connection = open()
    expect(await connection.adopt(JSON.stringify({ v: 1, url: 'http://127.0.0.1:9094', token: TOKEN }))).toBe(true)
    expect(await connection.get()).toEqual({ url: 'http://127.0.0.1:9094', token: TOKEN })
    expect(atob(store.value() ?? '')).not.toContain(TOKEN)
    expect(await open().get()).toMatchObject({ url: 'http://127.0.0.1:9094' })
    expect(await open().adopt('not a record')).toBe(false)
    expect(await open().adopt(JSON.stringify({ v: 1, url: 'http://pins.test', token: TOKEN }))).toBe(false)
  })

  it('does not open a ciphertext this principal did not make, and a later put replaces it', async () => {
    const { store, open } = fresh()
    store.set(btoa('something another key sealed'))
    const connection = createPinningConnection({ secrets: { available: async () => true, encrypt: async (plain) => plain, decrypt: async () => await Promise.reject(new Error('invalid')) }, store })
    expect(await connection.get()).toBeUndefined()
    expect(await open().put({ url: 'https://one.test/psa', token: TOKEN })).toBe(true)
    expect(await open().get()).toMatchObject({ url: 'https://one.test/psa' })
  })
})

describe('the first opening of a saved connection', () => {
  const saved = { url: 'https://pins.test/psa', token: TOKEN }
  async function slow () {
    const store = memoryStore()
    await createPinningConnection({ secrets: memorySecrets(true), store }).put(saved)
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const secrets = memorySecrets(true)
    return { store, release, connection: createPinningConnection({ secrets: { ...secrets, decrypt: async (sealed) => { await gate; return await secrets.decrypt(sealed) } }, store }) }
  }

  it('is what every read made meanwhile answers', async () => {
    const { connection, release } = await slow()
    const views = Promise.all([connection.view(), connection.view()])
    release()
    expect((await views).map((view) => view.set)).toEqual([true, true])
  })

  it('never replaces a connection put or forgotten while it was still being opened', async () => {
    const put = await slow()
    void put.connection.get()
    const written = put.connection.put({ url: 'https://other.test/psa', token: TOKEN })
    put.release()
    await written
    expect((await put.connection.get())?.url).toBe('https://other.test/psa')

    const forgotten = await slow()
    void forgotten.connection.get()
    const gone = forgotten.connection.forget()
    forgotten.release()
    await gone
    expect(await forgotten.connection.get()).toBeUndefined()
    expect(forgotten.store.get()).toBeNull()
  })
})
