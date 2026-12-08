import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SESSION_ONLY_STORAGE } from '../../../../../main/keyring/seed-store.js'
import { createFakeKeyring } from '../../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../../main/standards/model-providers/credential-vault.js'
import { checkGateway, checkServiceAddress, checkToken, createPinningConnection } from '../pinning-connection.js'

const TOKEN = 'tk_live_8f3a91c2d7e04b65a1f0'

function fresh (): { path: string, open: () => ReturnType<typeof createPinningConnection> } {
  const path = join(mkdtempSync(join(tmpdir(), 'orivon-pinning-')), 'pinning-credentials.json')
  return { path, open: () => createPinningConnection({ vault: createCredentialVault({ path, storage: createFakeKeyring() }) }) }
}

describe('the address of a service', () => {
  it('is an https address with no name, password or query, and a path is kept without its trailing slash', () => {
    expect(checkServiceAddress('https://api.pinata.cloud/psa/')).toEqual({ ok: true, url: 'https://api.pinata.cloud/psa', local: false })
    expect(checkServiceAddress(' https://api.filebase.io/v1/ipfs ')).toEqual({ ok: true, url: 'https://api.filebase.io/v1/ipfs', local: false })
    for (const bad of ['', 'api.pinata.cloud', 'ftp://x.test/', 'https://u:p@pins.test/', 'https://pins.test/psa?token=x', 'https://pins.test/#x', 'http://pins.test/psa']) {
      expect(checkServiceAddress(bad).ok).toBe(false)
    }
  })

  it('may be a server of this computer or of a home network, which is reached at that address alone', () => {
    expect(checkServiceAddress('http://127.0.0.1:9094/')).toEqual({ ok: true, url: 'http://127.0.0.1:9094', local: true })
    expect(checkServiceAddress('http://192.168.1.20:9097/psa')).toMatchObject({ ok: true, local: true })
    expect(checkServiceAddress('http://pins.example.test/')).toMatchObject({ ok: false })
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
  it('keeps the address, the gateway and the token as one sealed record, and the file shows none of them', async () => {
    const { path, open } = fresh()
    const connection = open()
    expect(await connection.get()).toBeUndefined()
    expect(await connection.put({ url: 'https://api.pinata.cloud/psa', local: false, gateway: 'https://gw.pinata.test', token: TOKEN })).toBe(true)
    const file = readFileSync(path, 'utf8')
    for (const secret of [TOKEN, 'pinata', 'gw.pinata.test']) expect(file).not.toContain(secret)
    expect(await open().get()).toEqual({ url: 'https://api.pinata.cloud/psa', local: false, gateway: 'https://gw.pinata.test', token: TOKEN })
    expect(await open().view()).toEqual({ set: true, host: 'api.pinata.cloud', gatewayHost: 'gw.pinata.test', persistent: true })
    expect(JSON.stringify(await open().view())).not.toContain(TOKEN)
  })

  it('is replaced whole by the next, and gone when forgotten, on disk as well', async () => {
    const { path, open } = fresh()
    const connection = open()
    await connection.put({ url: 'https://one.test/psa', local: false, token: TOKEN })
    await connection.put({ url: 'https://two.test/psa', local: false, token: `${TOKEN}2` })
    expect(await connection.get()).toMatchObject({ url: 'https://two.test/psa', token: `${TOKEN}2` })
    expect((await connection.get())?.gateway).toBeUndefined()
    await connection.forget()
    expect(await connection.get()).toBeUndefined()
    expect(await open().get()).toBeUndefined()
    expect(existsSync(path)).toBe(true)
    expect(readFileSync(path, 'utf8')).not.toContain('two.test')
    expect(await connection.view()).toEqual({ set: false, persistent: true })
  })

  it('reads nothing from a record that is not one it wrote, rather than using half of it', async () => {
    const { path, open } = fresh()
    const vault = createCredentialVault({ path, storage: createFakeKeyring() })
    for (const bad of ['not json', JSON.stringify({ v: 2, url: 'https://a.test', token: TOKEN }), JSON.stringify({ v: 1, url: 'https://u:p@a.test', token: TOKEN }), JSON.stringify({ v: 1, url: 'https://a.test', token: 'x y z 1234567' }), JSON.stringify({ v: 1, url: 'https://a.test', token: TOKEN, gateway: 'ftp://gw.test' })]) {
      await vault.put('ipfs-pinning', bad)
      expect(await createPinningConnection({ vault }).get()).toBeUndefined()
    }
    expect(open()).toBeDefined()
  })

  it('lives in memory for this run when no system keyring is behind the storage, and says so', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'orivon-pinning-')), 'pinning-credentials.json')
    const connection = createPinningConnection({ vault: createCredentialVault({ path, storage: SESSION_ONLY_STORAGE }) })
    expect(await connection.put({ url: 'https://one.test/psa', local: false, token: TOKEN })).toBe(true)
    expect(existsSync(path)).toBe(false)
    expect(await connection.view()).toMatchObject({ set: true, persistent: false })
    expect(await connection.get()).toMatchObject({ token: TOKEN })
  })
})
