import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SESSION_ONLY_STORAGE } from '../../../keyring/seed-store.js'
import { createFakeKeyring } from '../../../passwords/dev-password-storage.js'
import { MAX_SECRET, createCredentialVault } from '../credential-vault.js'

let dir: string
let path: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-model-credentials-'))
  path = join(dir, 'model-credentials.json')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const SECRET = 'sk-test-0123456789abcdef'

describe('the secrets of the connections', () => {
  it('keeps a secret as ciphertext, never as plain text, and gives it back to the provider that asks', async () => {
    const vault = createCredentialVault({ path, storage: createFakeKeyring() })
    expect(await vault.put('conn-1', SECRET)).toBe(true)
    expect(await vault.get('conn-1')).toBe(SECRET)
    const onDisk = readFileSync(path, 'utf8')
    expect(onDisk).not.toContain(SECRET)
    expect(onDisk).not.toContain(Buffer.from(SECRET).toString('base64'))
    expect(await vault.persistent()).toBe(true)
  })

  it('reads a secret back in the next run', async () => {
    await createCredentialVault({ path, storage: createFakeKeyring() }).put('conn-1', SECRET)
    const next = createCredentialVault({ path, storage: createFakeKeyring() })
    expect(next.has('conn-1')).toBe(true)
    expect(await next.get('conn-1')).toBe(SECRET)
  })

  it('lists the id of every secret it keeps, on disk and for this run alone', async () => {
    const vault = createCredentialVault({ path, storage: createFakeKeyring() })
    await vault.put('conn-1', SECRET)
    await vault.put('conn-2', 'another-secret-value')
    expect([...vault.ids()].sort()).toEqual(['conn-1', 'conn-2'])
    await vault.remove('conn-1')
    expect(vault.ids()).toEqual(['conn-2'])
    const session = createCredentialVault({ path: join(dir, 'session.json'), storage: SESSION_ONLY_STORAGE })
    await session.put('conn-3', SECRET)
    expect(session.ids()).toEqual(['conn-3'])
  })

  it('removes the secret from memory and from the file when the connection is removed', async () => {
    const vault = createCredentialVault({ path, storage: createFakeKeyring() })
    await vault.put('conn-1', SECRET)
    await vault.put('conn-2', 'another-secret-value')
    await vault.remove('conn-1')
    expect(vault.has('conn-1')).toBe(false)
    expect(await vault.get('conn-1')).toBeUndefined()
    const file = JSON.parse(readFileSync(path, 'utf8')) as { secrets: Record<string, string> }
    expect(Object.keys(file.secrets)).toEqual(['conn-2'])
    expect(await createCredentialVault({ path, storage: createFakeKeyring() }).get('conn-1')).toBeUndefined()
  })

  it('says so, and still keeps the secret, when the file could not be updated', async () => {
    const folder = join(dir, 'kept')
    const vault = createCredentialVault({ path: join(folder, 'model-credentials.json'), storage: createFakeKeyring() })
    await vault.put('conn-1', SECRET)
    rmSync(folder, { recursive: true })
    writeFileSync(folder, 'in the way')
    await expect(vault.remove('conn-1')).rejects.toBeDefined()
    expect(vault.has('conn-1'), 'a removal that did not reach the file is not claimed').toBe(true)
  })

  it('keeps a secret for this run only, and writes no file, where no real keyring is behind the storage', async () => {
    const vault = createCredentialVault({ path, storage: SESSION_ONLY_STORAGE })
    expect(await vault.put('conn-1', SECRET)).toBe(true)
    expect(await vault.get('conn-1')).toBe(SECRET)
    expect(existsSync(path)).toBe(false)
    expect(await vault.persistent()).toBe(false)
    await vault.remove('conn-1')
    expect(await vault.get('conn-1')).toBeUndefined()
  })

  it('writes no file on a system whose storage is the plain-text fallback', async () => {
    const plain = { ...createFakeKeyring(), getSelectedStorageBackend: () => 'basic_text' }
    const vault = createCredentialVault({ path, storage: plain, platform: 'linux' })
    expect(await vault.put('conn-1', SECRET)).toBe(true)
    expect(existsSync(path)).toBe(false)
  })

  it('leaves a file it cannot read exactly as it is, and keeps secrets for this run only', async () => {
    writeFileSync(path, '{ not json')
    const vault = createCredentialVault({ path, storage: createFakeKeyring() })
    expect(await vault.put('conn-1', SECRET)).toBe(true)
    expect(await vault.get('conn-1')).toBe(SECRET)
    expect(readFileSync(path, 'utf8')).toBe('{ not json')
  })

  it('refuses an id that is not a connection id, an empty secret and one past the bound', async () => {
    const vault = createCredentialVault({ path, storage: createFakeKeyring() })
    expect(await vault.put('../escape', SECRET)).toBe(false)
    expect(await vault.put('conn-1', '')).toBe(false)
    expect(await vault.put('conn-1', 'k'.repeat(MAX_SECRET + 1))).toBe(false)
    expect(vault.has('conn-1')).toBe(false)
  })

  it('keeps a secret of exactly 16384 bytes, across a restart, and refuses one of 16385', async () => {
    const vault = createCredentialVault({ path, storage: createFakeKeyring() })
    const longest = 'k'.repeat(16_384)
    expect(MAX_SECRET).toBe(16_384)
    expect(await vault.put('conn-1', longest)).toBe(true)
    expect(await vault.put('conn-2', 'k'.repeat(16_385))).toBe(false)
    expect(vault.has('conn-2')).toBe(false)
    const reopened = createCredentialVault({ path, storage: createFakeKeyring() })
    expect(await reopened.get('conn-1')).toBe(longest)
    expect(await reopened.get('conn-2')).toBeUndefined()
  })

  it('does not keep a secret it could not write down, and leaves the earlier one', async () => {
    const vault = createCredentialVault({ path, storage: createFakeKeyring() })
    await vault.put('conn-1', SECRET)
    const failing = { ...createFakeKeyring(), encryptStringAsync: async () => { throw new Error('locked') } }
    const broken = createCredentialVault({ path, storage: failing })
    expect(await broken.put('conn-1', 'replacement-secret')).toBe(false)
    expect(await createCredentialVault({ path, storage: createFakeKeyring() }).get('conn-1')).toBe(SECRET)
  })

  it('says what a read found: the secret, none kept, a keyring that did not answer, or a secret it cannot open', async () => {
    const vault = createCredentialVault({ path, storage: createFakeKeyring() })
    await vault.put('conn-1', SECRET)
    expect(await vault.read('conn-1')).toEqual({ state: 'ok', secret: SECRET })
    expect(await vault.read('conn-9')).toEqual({ state: 'none' })
    const session = createCredentialVault({ path: join(dir, 'session.json'), storage: SESSION_ONLY_STORAGE })
    await session.put('conn-3', SECRET)
    expect(await session.read('conn-3')).toEqual({ state: 'ok', secret: SECRET })
    // The keyring answers and cannot decrypt what is kept: the secret is unreadable. It does not answer: the read is asked again later.
    const failing = (answers: () => Promise<boolean>): ReturnType<typeof createFakeKeyring> => ({ ...createFakeKeyring(), isAsyncEncryptionAvailable: answers, decryptStringAsync: async () => { throw new Error('could not decrypt') } })
    expect(await createCredentialVault({ path, storage: failing(async () => true) }).read('conn-1')).toEqual({ state: 'unreadable' })
    expect(await createCredentialVault({ path, storage: failing(async () => false) }).read('conn-1')).toEqual({ state: 'refused' })
    expect(await createCredentialVault({ path, storage: failing(async () => { throw new Error('the keyring is not up') }) }).read('conn-1')).toEqual({ state: 'refused' })
  })

  it('reads a secret as refused, never as unreadable, in a run with no real keyring behind the storage: the one that sealed it is not here to answer', async () => {
    const vault = createCredentialVault({ path, storage: createFakeKeyring() })
    await vault.put('conn-1', SECRET)
    // Chromium's plain-text fallback says encryption is available, and cannot open what a real keyring sealed.
    const fallback = { ...createFakeKeyring(), getSelectedStorageBackend: () => 'basic_text', decryptStringAsync: async () => { throw new Error('could not decrypt') } }
    expect(await createCredentialVault({ path, storage: fallback, platform: 'linux' }).read('conn-1')).toEqual({ state: 'refused' })
    // The same failure under a real keyring that answers is a secret that cannot be opened.
    expect(await createCredentialVault({ path, storage: { ...fallback, getSelectedStorageBackend: () => 'gnome_libsecret' }, platform: 'linux' }).read('conn-1')).toEqual({ state: 'unreadable' })
  })

  it('reads a secret as unreadable, never as none, when the file that holds the secrets could not be read', async () => {
    writeFileSync(path, '{ not json')
    const vault = createCredentialVault({ path, storage: createFakeKeyring() })
    expect(await vault.read('conn-1')).toEqual({ state: 'unreadable' })
    await vault.put('conn-1', SECRET)
    expect(await vault.read('conn-1')).toEqual({ state: 'ok', secret: SECRET })
  })

  it('gives the secret through `get` exactly when `read` found it, and none for every other state, and logs and returns nothing of the secret', async () => {
    const vault = createCredentialVault({ path, storage: createFakeKeyring() })
    await vault.put('conn-1', SECRET)
    const broken = createCredentialVault({ path, storage: { ...createFakeKeyring(), decryptStringAsync: async () => { throw new Error(SECRET) } } })
    for (const [reading, id] of [[vault, 'conn-1'], [vault, 'conn-9'], [broken, 'conn-1']] as const) {
      const found = await reading.read(id)
      expect(await reading.get(id)).toBe(found.state === 'ok' ? found.secret : undefined)
    }
    expect(JSON.stringify(await broken.read('conn-1'))).not.toContain(SECRET)
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).not.toContain(SECRET)
  })

  it('serialises two changes, so the file holds both', async () => {
    const vault = createCredentialVault({ path, storage: createFakeKeyring() })
    await Promise.all([vault.put('conn-1', 'first-secret'), vault.put('conn-2', 'second-secret')])
    const file = JSON.parse(readFileSync(path, 'utf8')) as { secrets: Record<string, string> }
    expect(Object.keys(file.secrets).sort()).toEqual(['conn-1', 'conn-2'])
  })
})
