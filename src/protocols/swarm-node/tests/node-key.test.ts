import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KEYS_DIR, KEYSTORE_FILE, SESSION_DIR, addressOfKey, keystoreAddress, newSecretKey, openKey, plainKeyLeft, prepareKey, sealKey } from '../node-key.js'

let directory: string

beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'swarm-node-key-')) })
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

const PASSWORD = 'a'.repeat(48)
const KEPT = { value: PASSWORD, kept: true }
const keystorePath = (): string => join(directory, KEYS_DIR, KEYSTORE_FILE)

/** The Web3 Secret Storage definition's own PBKDF2 test vector: what any reader of the standard, the node's included, opens to this key. */
const STANDARD_VECTOR = {
  crypto: {
    cipher: 'aes-128-ctr',
    cipherparams: { iv: '6087dab2f9fdbbfaddc31a909735c1e6' },
    ciphertext: '5318b4d5bcd28de64ee5559e671353e16f075ecae9f99c7a79a38af5f869aa46',
    kdf: 'pbkdf2',
    kdfparams: { c: 262144, dklen: 32, prf: 'hmac-sha256', salt: 'ae3cd4e7013836a3df6bd7241b12db061dbe2c6785853cce422d148a624ce0bd' },
    mac: '517ead924a9d0dc3124507e3393d175ce3ff7c1e96529c6c555ce9e51205e9b2'
  },
  id: '3198bc9c-6672-5ab3-d995-4942343ae5b6',
  version: 3
}

describe('the keystore', () => {
  it('opens the standard\'s own test vector to its key', async () => {
    const key = await openKey(JSON.stringify(STANDARD_VECTOR), 'testpassword')
    expect(Buffer.from(key ?? []).toString('hex')).toBe('7a28b5ba57c53603b0b07b56bba752f7784bf506fa95edc395f5cf6c7514fe9d')
  })

  it('opens what it sealed, with the password it was sealed with and no other', async () => {
    const key = newSecretKey()
    const text = await sealKey(key, PASSWORD)
    expect(await openKey(text, PASSWORD)).toEqual(Buffer.from(key))
    expect(await openKey(text, 'b'.repeat(48))).toBeUndefined()
  })

  it('writes the parameters the node reads and nothing of the key or the password in plain text', async () => {
    const key = newSecretKey()
    const text = await sealKey(key, PASSWORD)
    const parsed = JSON.parse(text) as { version: number, crypto: { cipher: string, kdf: string, kdfparams: { c: number, dklen: number, prf: string } } }
    expect(parsed).toMatchObject({ version: 3, crypto: { cipher: 'aes-128-ctr', kdf: 'pbkdf2', kdfparams: { c: 262_144, dklen: 32, prf: 'hmac-sha256' } } })
    expect(text).not.toContain(Buffer.from(key).toString('hex'))
    expect(text).not.toContain(PASSWORD)
  })

  it('uses a new salt, initialisation vector and id each time', async () => {
    const key = newSecretKey()
    const [first, second] = [JSON.parse(await sealKey(key, PASSWORD)) as { id: string, crypto: { ciphertext: string, cipherparams: { iv: string }, kdfparams: { salt: string } } }, JSON.parse(await sealKey(key, PASSWORD)) as { id: string, crypto: { ciphertext: string, cipherparams: { iv: string }, kdfparams: { salt: string } } }]
    expect(first.id).not.toBe(second.id)
    expect(first.crypto.kdfparams.salt).not.toBe(second.crypto.kdfparams.salt)
    expect(first.crypto.cipherparams.iv).not.toBe(second.crypto.cipherparams.iv)
    expect(first.crypto.ciphertext).not.toBe(second.crypto.ciphertext)
  })

  it('refuses a key that is not a secp256k1 secret', async () => {
    await expect(sealKey(new Uint8Array(32), PASSWORD)).rejects.toThrow(RangeError)
    await expect(sealKey(new Uint8Array(31).fill(1), PASSWORD)).rejects.toThrow(RangeError)
  })

  it('does not open a keystore that was changed, or that asks for what this build does not write', async () => {
    const text = JSON.parse(await sealKey(newSecretKey(), PASSWORD)) as { crypto: { ciphertext: string, kdf: string, cipher: string, kdfparams: { c: number } } }
    const changed = (edit: (copy: typeof text) => void): string => { const copy = structuredClone(text); edit(copy); return JSON.stringify(copy) }
    expect(await openKey(changed((copy) => { copy.crypto.ciphertext = `${copy.crypto.ciphertext.slice(0, -2)}00` }), PASSWORD)).toBeUndefined()
    expect(await openKey(changed((copy) => { copy.crypto.kdf = 'scrypt' }), PASSWORD)).toBeUndefined()
    expect(await openKey(changed((copy) => { copy.crypto.cipher = 'aes-256-cbc' }), PASSWORD)).toBeUndefined()
    expect(await openKey(changed((copy) => { copy.crypto.kdfparams.c = 1_000_000_000 }), PASSWORD)).toBeUndefined()
    expect(await openKey(changed((copy) => { copy.crypto.kdfparams.c = 0 }), PASSWORD)).toBeUndefined()
    expect(await openKey('not json', PASSWORD)).toBeUndefined()
    expect(await openKey('{}', PASSWORD)).toBeUndefined()
  })
})

describe('the address a keystore names', () => {
  it('is the address of the key: the standard\'s own test vector\'s key has the address its definition gives', async () => {
    const key = await openKey(JSON.stringify(STANDARD_VECTOR), 'testpassword')
    expect(addressOfKey(key as Uint8Array)).toBe('0x008aeeda4d805471df9b2a5b0f38a0c3bcba786b')
  })

  it('is written when a keystore is sealed, and read back as 0x and lowercase hex', async () => {
    const key = newSecretKey()
    const text = await sealKey(key, PASSWORD)
    expect(keystoreAddress(text)).toBe(addressOfKey(key))
    expect(keystoreAddress(text)).toMatch(/^0x[0-9a-f]{40}$/)
  })

  it('is none for a keystore that names none or names something that is not an address', () => {
    expect(keystoreAddress(JSON.stringify(STANDARD_VECTOR))).toBeUndefined()
    expect(keystoreAddress(JSON.stringify({ address: 'xyz' }))).toBeUndefined()
    expect(keystoreAddress(JSON.stringify({ address: 12 }))).toBeUndefined()
    expect(keystoreAddress('not json')).toBeUndefined()
  })

  it('is added to a keystore an earlier start made, with the same key and the same wallet', async () => {
    const key = newSecretKey()
    const old = JSON.parse(await sealKey(key, PASSWORD)) as Record<string, unknown>
    delete old['address']
    await mkdir(join(directory, KEYS_DIR), { recursive: true })
    await writeFile(keystorePath(), JSON.stringify(old))
    expect((await prepareKey(directory, KEPT)).outcome).toBe('opened')
    const after = await readFile(keystorePath(), 'utf8')
    expect(keystoreAddress(after)).toBe(addressOfKey(key))
    expect(await openKey(after, PASSWORD)).toEqual(Buffer.from(key))
  })

  it('is corrected in a keystore that names another address than its key has', async () => {
    const key = newSecretKey()
    const lying = JSON.parse(await sealKey(key, PASSWORD)) as Record<string, unknown>
    lying['address'] = 'ab'.repeat(20)
    await mkdir(join(directory, KEYS_DIR), { recursive: true })
    await writeFile(keystorePath(), JSON.stringify(lying))
    await prepareKey(directory, KEPT)
    expect(keystoreAddress(await readFile(keystorePath(), 'utf8'))).toBe(addressOfKey(key))
  })

  it('is left alone when it already names the key\'s address: the file is not written again', async () => {
    await prepareKey(directory, KEPT)
    const before = await readFile(keystorePath(), 'utf8')
    await prepareKey(directory, KEPT)
    expect(await readFile(keystorePath(), 'utf8')).toBe(before)
  })

  it('is named in the keystore of a run that keeps no key too', async () => {
    await prepareKey(directory, { value: PASSWORD, kept: false })
    expect(keystoreAddress(await readFile(join(directory, SESSION_DIR, KEYS_DIR, KEYSTORE_FILE), 'utf8'))).toMatch(/^0x[0-9a-f]{40}$/)
  })
})

describe('prepareKey, with a kept secret', () => {
  it('makes a keystore on the first start and opens the same one after', async () => {
    expect(await prepareKey(directory, KEPT)).toEqual({ outcome: 'made', unopened: false, plainLeft: false })
    const first = await readFile(keystorePath(), 'utf8')
    expect(await prepareKey(directory, KEPT)).toEqual({ outcome: 'opened', unopened: false, plainLeft: false })
    expect(await readFile(keystorePath(), 'utf8')).toBe(first)
  })

  it('moves the key of identity.json when signing.key is absent, and the key of signing.key when identity.json is absent', async () => {
    const identityKey = newSecretKey()
    await writeFile(join(directory, 'identity.json'), JSON.stringify({ signing_key: Buffer.from(identityKey).toString('hex'), overlay_nonce: '00', libp2p_keypair: '00' }))
    expect(await prepareKey(directory, KEPT)).toMatchObject({ outcome: 'moved' })
    expect(await openKey(await readFile(keystorePath(), 'utf8'), PASSWORD)).toEqual(Buffer.from(identityKey))
    expect(await readdir(directory)).not.toContain('identity.json')

    await rm(join(directory, KEYS_DIR), { recursive: true })
    const signingKey = newSecretKey()
    await writeFile(join(directory, 'signing.key'), `${Buffer.from(signingKey).toString('hex')}\n`)
    expect(await prepareKey(directory, KEPT)).toMatchObject({ outcome: 'moved' })
    expect(await openKey(await readFile(keystorePath(), 'utf8'), PASSWORD)).toEqual(Buffer.from(signingKey))
    expect(await readdir(directory)).not.toContain('signing.key')
  })

  it('makes a new key, not a key out of a plain file that does not hold one', async () => {
    await writeFile(join(directory, 'identity.json'), '{"signing_key":"not hex"}')
    await writeFile(join(directory, 'signing.key'), 'zz')
    expect(await prepareKey(directory, KEPT)).toMatchObject({ outcome: 'made' })
  })

  it('leaves a plain key in place that differs from the keystore\'s, and says so', async () => {
    await prepareKey(directory, KEPT)
    const other = Buffer.from(newSecretKey()).toString('hex')
    await writeFile(join(directory, 'signing.key'), other)
    expect(await prepareKey(directory, KEPT)).toEqual({ outcome: 'opened', unopened: false, plainLeft: true })
    expect(await readFile(join(directory, 'signing.key'), 'utf8')).toBe(other)
  })

  it('sets aside a keystore its password does not open, under a name that is never taken twice', async () => {
    await mkdir(join(directory, KEYS_DIR), { recursive: true })
    const stranger = await sealKey(newSecretKey(), 'c'.repeat(48))
    await writeFile(keystorePath(), stranger)
    expect(await prepareKey(directory, KEPT)).toMatchObject({ unopened: true })
    const stranger2 = await sealKey(newSecretKey(), 'd'.repeat(48))
    await writeFile(keystorePath(), stranger2)
    expect(await prepareKey(directory, KEPT)).toMatchObject({ unopened: true })
    const names = (await readdir(join(directory, KEYS_DIR))).sort()
    expect(names).toEqual([KEYSTORE_FILE, `${KEYSTORE_FILE}.unopened`, `${KEYSTORE_FILE}.unopened-2`])
    expect(await readFile(join(directory, KEYS_DIR, `${KEYSTORE_FILE}.unopened`), 'utf8')).toBe(stranger)
    expect(await readFile(join(directory, KEYS_DIR, `${KEYSTORE_FILE}.unopened-2`), 'utf8')).toBe(stranger2)
  })
})

describe('prepareKey, with a secret that dies with the run', () => {
  const RUN = { value: 'b'.repeat(48), kept: false }

  it('makes a key of its own in session/, a new one at every start, and touches nothing kept', async () => {
    await prepareKey(directory, KEPT)
    const kept = await readFile(keystorePath(), 'utf8')
    expect(await prepareKey(directory, RUN)).toEqual({ outcome: 'session', unopened: false, plainLeft: false })
    const first = await readFile(join(directory, SESSION_DIR, KEYS_DIR, KEYSTORE_FILE), 'utf8')
    await prepareKey(directory, RUN)
    expect(await readFile(join(directory, SESSION_DIR, KEYS_DIR, KEYSTORE_FILE), 'utf8')).not.toBe(first)
    expect(await readFile(keystorePath(), 'utf8')).toBe(kept)
  })

  it('leaves a plain key byte for byte where it is, since it may be the only copy of the node\'s wallet, and says so', async () => {
    const identity = JSON.stringify({ signing_key: Buffer.from(newSecretKey()).toString('hex'), overlay_nonce: '00', libp2p_keypair: '00' })
    const signing = `${Buffer.from(newSecretKey()).toString('hex')}\n`
    await writeFile(join(directory, 'identity.json'), identity)
    await writeFile(join(directory, 'signing.key'), signing)
    expect(await prepareKey(directory, RUN)).toEqual({ outcome: 'session', unopened: false, plainLeft: true })
    expect(await readFile(join(directory, 'identity.json'), 'utf8')).toBe(identity)
    expect(await readFile(join(directory, 'signing.key'), 'utf8')).toBe(signing)
    expect(plainKeyLeft(directory)).toBe(true)
    expect((await readdir(directory)).sort()).toEqual(['identity.json', SESSION_DIR, 'signing.key'])
  })

  it('leaves the plain key through any number of starts without a secret store, and the first start with one moves it', async () => {
    const key = newSecretKey()
    const hex = Buffer.from(key).toString('hex')
    await writeFile(join(directory, 'signing.key'), hex)
    for (let start = 0; start < 3; start++) expect(await prepareKey(directory, RUN)).toMatchObject({ plainLeft: true })
    expect(await readFile(join(directory, 'signing.key'), 'utf8')).toBe(hex)
    expect(await prepareKey(directory, KEPT)).toEqual({ outcome: 'moved', unopened: false, plainLeft: false })
    expect(await openKey(await readFile(keystorePath(), 'utf8'), PASSWORD)).toEqual(Buffer.from(key))
    expect(await readdir(directory)).not.toContain('signing.key')
    expect(plainKeyLeft(directory)).toBe(false)
  })

  it('reports no plain key when there is none, or when the files hold none', async () => {
    expect(await prepareKey(directory, RUN)).toMatchObject({ plainLeft: false })
    await writeFile(join(directory, 'identity.json'), '{}')
    await writeFile(join(directory, 'signing.key'), 'not a key')
    expect(await prepareKey(directory, RUN)).toMatchObject({ plainLeft: false })
    expect(plainKeyLeft(directory)).toBe(false)
  })
})
