import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SESSION_ONLY_STORAGE } from '../../keyring/seed-store.js'
import { createFakeKeyring } from '../../passwords/dev-password-storage.js'
import { createCredentialVault } from '../../standards/model-providers/credential-vault.js'
import type { CredentialVault } from '../../standards/model-providers/credential-vault.js'
import { KEY_PASSWORD_ID, PLAIN_PASSWORD_FILE, createNodeKeySeal } from '../swarm-node-key.js'

let dir: string
let dataDir: string
let vaultFile: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-swarm-key-'))
  dataDir = join(dir, 'swarm-node')
  vaultFile = join(dir, 'swarm-node-key.json')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const OLD = '0123456789abcdef0123456789abcdef0123456789abcdef'
const sealWith = (storage = createFakeKeyring()) => createNodeKeySeal({ vault: createCredentialVault({ path: vaultFile, storage }), dataDir: () => dataDir })
const everythingOnDisk = (): string => readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((name) => {
  try { return readFileSync(join(dir, name), 'utf8') } catch { return '' }
}).join('\n')

describe('the password of the Swarm node\'s key, with a secret store behind the vault', () => {
  it('makes a generated password, keeps it only as ciphertext, and says the key is sealed', async () => {
    const seal = sealWith()
    expect(seal.storage()).toBe('unused')
    const secret = await seal.secret()
    expect(secret.kept).toBe(true)
    expect(secret.value).toMatch(/^[0-9a-f]{48}$/)
    expect(seal.storage()).toBe('kept')
    expect(existsSync(vaultFile)).toBe(true)
    expect(everythingOnDisk()).not.toContain(secret.value)
  })

  it('gives the same password at every start, and in the next run', async () => {
    const first = await sealWith().secret()
    const again = createNodeKeySeal({ vault: createCredentialVault({ path: vaultFile, storage: createFakeKeyring() }), dataDir: () => dataDir })
    expect((await again.secret()).value).toBe(first.value)
    expect((await again.secret()).value).toBe(first.value)
  })

  it('moves a plain password file into the store once, keeps its value, and deletes its file', async () => {
    mkdirSync(dataDir, { recursive: true })
    const file = join(dataDir, PLAIN_PASSWORD_FILE)
    writeFileSync(file, `${OLD}\n`, { mode: 0o600 })
    const secret = await sealWith().secret()
    expect(secret).toEqual({ value: OLD, kept: true })
    expect(existsSync(file)).toBe(false)
    expect(everythingOnDisk()).not.toContain(OLD)
    const next = await sealWith().secret()
    expect(next.value).toBe(OLD)
  })

  it('leaves the plain file in place when the password could not be sealed, so nothing is lost', async () => {
    mkdirSync(dataDir, { recursive: true })
    const file = join(dataDir, PLAIN_PASSWORD_FILE)
    writeFileSync(file, OLD)
    const vault: CredentialVault = {
      persistent: async () => true,
      ids: () => [],
      has: () => false,
      get: async () => undefined,
      put: async () => false,
      remove: async () => {}
    }
    const seal = createNodeKeySeal({ vault, dataDir: () => dataDir })
    const secret = await seal.secret()
    expect(secret.kept).toBe(false)
    expect(secret.value).not.toBe(OLD)
    expect(seal.storage()).toBe('session')
  })

  it('does not replace a password the store holds but cannot give back', async () => {
    let put = 0
    const vault: CredentialVault = {
      persistent: async () => true,
      ids: () => [],
      has: () => true,
      get: async () => undefined,
      put: async () => { put += 1; return true },
      remove: async () => {}
    }
    const seal = createNodeKeySeal({ vault, dataDir: () => dataDir })
    const secret = await seal.secret()
    expect(put).toBe(0)
    expect(secret.kept).toBe(false)
    expect(seal.storage()).toBe('session')
  })

  it('falls back to a password for this run when the vault throws', async () => {
    const vault: CredentialVault = {
      persistent: async () => { throw new Error('keyring locked') },
      ids: () => [],
      has: () => false,
      get: async () => undefined,
      put: async () => false,
      remove: async () => {}
    }
    const seal = createNodeKeySeal({ vault, dataDir: () => dataDir })
    expect((await seal.secret()).kept).toBe(false)
    expect(seal.storage()).toBe('session')
  })

  it('tells the scrub every password it hands out, kept or for the run, so a line that came to hold one is cleaned', async () => {
    const noted: string[] = []
    const kept = createNodeKeySeal({ vault: createCredentialVault({ path: vaultFile, storage: createFakeKeyring() }), dataDir: () => dataDir, note: (password) => noted.push(password) })
    const keptSecret = await kept.secret()
    const session = createNodeKeySeal({ vault: createCredentialVault({ path: join(dir, 'other.json'), storage: SESSION_ONLY_STORAGE }), dataDir: () => dataDir, note: (password) => noted.push(password) })
    const sessionSecret = await session.secret()
    expect(noted).toEqual([keptSecret.value, sessionSecret.value])
  })

  it('uses the generator it was given', async () => {
    const seal = createNodeKeySeal({ vault: createCredentialVault({ path: vaultFile, storage: createFakeKeyring() }), dataDir: () => dataDir, generate: () => 'c'.repeat(40) })
    expect((await seal.secret()).value).toBe('c'.repeat(40))
  })
})

describe('the password of the Swarm node\'s key, with no secret store', () => {
  it('lives in memory for this run, writes nothing, and says so', async () => {
    const seal = sealWith(SESSION_ONLY_STORAGE)
    const secret = await seal.secret()
    expect(secret.kept).toBe(false)
    expect(secret.value).toMatch(/^[0-9a-f]{48}$/)
    expect(seal.storage()).toBe('session')
    expect(existsSync(vaultFile)).toBe(false)
    expect(everythingOnDisk()).not.toContain(secret.value)
  })

  it('gives the same run-only password at every start of the run', async () => {
    const seal = sealWith(SESSION_ONLY_STORAGE)
    expect((await seal.secret()).value).toBe((await seal.secret()).value)
  })

  it('deletes a plain password file, which no key of this run needs', async () => {
    mkdirSync(dataDir, { recursive: true })
    const file = join(dataDir, PLAIN_PASSWORD_FILE)
    writeFileSync(file, OLD)
    const secret = await sealWith(SESSION_ONLY_STORAGE).secret()
    expect(existsSync(file)).toBe(false)
    expect(secret.value).not.toBe(OLD)
  })

  it('names its vault entry in the vault\'s own alphabet', () => {
    expect(KEY_PASSWORD_ID).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/)
  })
})

describe('the node\'s wallet address, as its keystore names it', () => {
  const writeKeystore = async (where: string, password: string): Promise<string> => {
    const { addressOfKey, newSecretKey, sealKey } = await import('../../../protocols/swarm-node/node-key.js')
    const key = newSecretKey()
    mkdirSync(join(dataDir, where), { recursive: true })
    writeFileSync(join(dataDir, where, 'swarm.key'), await sealKey(key, password))
    return addressOfKey(key)
  }

  it('is none before a start has asked for the secret', async () => {
    await writeKeystore('keys', 'x')
    expect(sealWith().address()).toBeUndefined()
  })

  it('is the address in keys/ when the key is sealed by the secret store, and the one in session/ when it is not', async () => {
    const kept = sealWith()
    const sealed = await writeKeystore('keys', 'x')
    await kept.secret()
    expect(kept.address()).toBe(sealed)
    const run = sealWith(SESSION_ONLY_STORAGE)
    const fresh = await writeKeystore('session/keys', 'x')
    await run.secret()
    expect(run.address()).toBe(fresh)
  })

  it('is none when the keystore is missing or names no address', async () => {
    const seal = sealWith()
    await seal.secret()
    expect(seal.address()).toBeUndefined()
    mkdirSync(join(dataDir, 'keys'), { recursive: true })
    writeFileSync(join(dataDir, 'keys', 'swarm.key'), JSON.stringify({ version: 3 }))
    expect(seal.address()).toBeUndefined()
  })
})
