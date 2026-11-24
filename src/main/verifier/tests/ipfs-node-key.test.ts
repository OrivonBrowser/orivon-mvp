import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KEYS_FILE, KEYS_LOCK_DIRECTORY, KEY_SECRET } from '../../../protocols/ipfs-node/config.js'
import { IPFS_NODE_IDENTITY, featureOptions } from '../../../protocols/ipfs-node/protocol.js'
import { keepAnnouncedOptions, relayOptions } from '../../../protocols/ipfs-node/relay.js'
import { SESSION_ONLY_STORAGE } from '../../keyring/seed-store.js'
import { createFakeKeyring } from '../../passwords/dev-password-storage.js'
import { createCredentialVault } from '../../standards/model-providers/credential-vault.js'
import type { CredentialVault } from '../../standards/model-providers/credential-vault.js'
import { LocalNodeController } from '../local-node-controller.js'
import type { ControllerDeps } from '../local-node-controller.js'
import { IPFS_KEY_ID, IPFS_NODE_KEPT, configureIpfsNodeKey, ipfsNodeKeyStorage, ipfsNodeSecret } from '../ipfs-node-subsystem.js'
import { KEY_PASSWORD_ID, PLAIN_PASSWORD_FILE, createNodeKeySeal } from '../swarm-node-key.js'

const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
const PUBLISHING = { ...featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys']), ...relayOptions(RELAY) }

let dir: string
let dataDir: string
let vaultFile: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-ipfs-key-'))
  dataDir = join(dir, 'ipfs-node')
  vaultFile = join(dir, 'ipfs-node-key.json')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const keyring = (storage = createFakeKeyring()) => createCredentialVault({ path: vaultFile, storage })
const everythingOnDisk = (): string => readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((name) => {
  try { return readFileSync(join(dir, name), 'utf8') } catch { return '' }
}).join('\n')
const configured = (vault: Pick<CredentialVault, 'get' | 'put' | 'has' | 'persistent'> = keyring()): void => {
  configureIpfsNodeKey({ vault, dataDir: () => dataDir })
}

describe('the secret that seals the IPFS node\'s keys, with a secret store behind the vault', () => {
  it('makes a secret of the shape the node takes, keeps it only as ciphertext under its own vault name, and says the keys are sealed', async () => {
    configured()
    expect(ipfsNodeKeyStorage()).toBe('unused')
    const secret = await ipfsNodeSecret(PUBLISHING)
    expect(secret).toBeDefined()
    expect(secret?.kept).toBe(true)
    expect(KEY_SECRET.test(secret?.value ?? '')).toBe(true)
    expect(ipfsNodeKeyStorage()).toBe('kept')
    expect(everythingOnDisk()).not.toContain(secret?.value)
    const vault = keyring()
    expect(vault.has(IPFS_KEY_ID)).toBe(true)
    expect(vault.has(KEY_PASSWORD_ID)).toBe(false)
    expect(IPFS_KEY_ID).not.toBe(KEY_PASSWORD_ID)
  })

  it('gives the same secret at every start and in the next run, so the file sealed under it opens again', async () => {
    configured()
    const first = await ipfsNodeSecret(PUBLISHING)
    expect((await ipfsNodeSecret(PUBLISHING))?.value).toBe(first?.value)
    configured()
    expect((await ipfsNodeSecret(PUBLISHING))?.value).toBe(first?.value)
  })

  it('does not replace a secret the store holds but cannot give back, because the keys file is sealed under it', async () => {
    let put = 0
    configured({
      persistent: async () => true,
      has: () => true,
      get: async () => undefined,
      put: async () => { put += 1; return true }
    })
    const secret = await ipfsNodeSecret(PUBLISHING)
    expect(put).toBe(0)
    expect(secret?.kept).toBe(false)
    expect(ipfsNodeKeyStorage()).toBe('session')
  })

  it('asks the secret store for nothing while the person has switched announcing off, and the keys it sealed stay where they are', async () => {
    let asked = 0
    const vault = keyring()
    configured({ persistent: async () => await vault.persistent(), has: (id) => { asked += 1; return vault.has(id) }, get: async (id) => { asked += 1; return await vault.get(id) }, put: async (id, value) => { asked += 1; return await vault.put(id, value) } })
    const first = await ipfsNodeSecret(PUBLISHING)
    const askedBefore = asked
    expect(await ipfsNodeSecret({ ...PUBLISHING, ...keepAnnouncedOptions(false) })).toBeUndefined()
    expect(asked).toBe(askedBefore)
    expect((await ipfsNodeSecret({ ...PUBLISHING, ...keepAnnouncedOptions(true) }))?.value).toBe(first?.value)
  })

  it('gives the secret to a start that has no way to be reached and no yes to publishing, since the key routes answer on every start of a build that seals its keys, and to no build that does not', async () => {
    configured()
    const plain = featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys', 'punch'])
    const secret = await ipfsNodeSecret(plain)
    expect(secret).toMatchObject({ kept: true })
    expect(KEY_SECRET.test(secret?.value ?? '')).toBe(true)
    expect((await ipfsNodeSecret(PUBLISHING))?.value).toBe(secret?.value)
    expect(await ipfsNodeSecret(featureOptions(['add', 'pin', 'car', 'publish']))).toBeUndefined()
    expect(await ipfsNodeSecret({})).toBeUndefined()
  })

  it('does not touch a file beside the keys that looks like the Swarm node\'s plain password: that is not this node\'s to move', async () => {
    mkdirSync(dataDir, { recursive: true })
    const stray = join(dataDir, PLAIN_PASSWORD_FILE)
    writeFileSync(stray, 'ab'.repeat(24))
    configured()
    const secret = await ipfsNodeSecret(PUBLISHING)
    expect(existsSync(stray)).toBe(true)
    expect(secret?.value).not.toBe('ab'.repeat(24))
  })

  it('replaces a stored value the node would refuse, rather than start with keys in memory under a secret reported as kept', async () => {
    const vault = keyring()
    expect(await vault.put(IPFS_KEY_ID, 'abcdef0123456789abc')).toBe(true)
    configured(vault)
    const secret = await ipfsNodeSecret(PUBLISHING)
    expect(KEY_SECRET.test(secret?.value ?? '')).toBe(true)
    expect(secret?.value).not.toBe('abcdef0123456789abc')
  })

  it('can be told by its caller whether a plain key is left, because only the running node can see its own file', () => {
    expect(createNodeKeySeal({ vault: keyring(), dataDir: () => dataDir, plainLeft: () => true }).plainLeft()).toBe(true)
    expect(createNodeKeySeal({ vault: keyring(), dataDir: () => dataDir, plainLeft: () => false }).plainLeft()).toBe(false)
  })
})

describe('the same secret with no secret store', () => {
  it('lives in memory for this run, writes nothing, and says so', async () => {
    configured(keyring(SESSION_ONLY_STORAGE))
    const secret = await ipfsNodeSecret(PUBLISHING)
    expect(secret?.kept).toBe(false)
    expect(KEY_SECRET.test(secret?.value ?? '')).toBe(true)
    expect(ipfsNodeKeyStorage()).toBe('session')
    expect(existsSync(vaultFile)).toBe(false)
    expect(everythingOnDisk()).not.toContain(secret?.value)
  })

  it('falls back to a secret for this run when the vault throws', async () => {
    configured({ persistent: async () => { throw new Error('keyring locked') }, has: () => false, get: async () => undefined, put: async () => false })
    expect((await ipfsNodeSecret(PUBLISHING))?.kept).toBe(false)
    expect(ipfsNodeKeyStorage()).toBe('session')
  })

  it('is told to the scrub, kept or not, so a line that came to hold it is cleaned', async () => {
    const noted: string[] = []
    configureIpfsNodeKey({ vault: keyring(), dataDir: () => dataDir, note: (secret) => noted.push(secret) })
    const secret = await ipfsNodeSecret(PUBLISHING)
    expect(noted).toEqual([secret?.value])
  })
})

describe('when the secret store is asked', () => {
  it('only for a start that keeps keys, so a build that seals none and a person who switched announcing off are never asked by their keyring', async () => {
    const vault = { persistent: vi.fn(async () => true), has: vi.fn(() => false), get: vi.fn(async () => undefined), put: vi.fn(async () => true) }
    configured(vault)
    expect(await ipfsNodeSecret({})).toBeUndefined()
    expect(await ipfsNodeSecret({ ...featureOptions(['add', 'pin', 'car']), ...relayOptions(RELAY) })).toBeUndefined()
    expect(await ipfsNodeSecret({ ...featureOptions(['add', 'pin', 'car', 'publish']), ...relayOptions(RELAY) })).toBeUndefined()
    expect(await ipfsNodeSecret({ ...PUBLISHING, ...keepAnnouncedOptions(false) })).toBeUndefined()
    expect(vault.persistent).not.toHaveBeenCalled()
    expect(ipfsNodeKeyStorage()).toBe('unused')
    // A build that seals its keys has them on every other start, with no relay and no yes to publishing.
    expect(await ipfsNodeSecret({ ...featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys']) })).toBeDefined()
    expect(vault.persistent).toHaveBeenCalledTimes(1)
  })

  it('and hands none before the secret store is known, so the node keeps its keys in memory', async () => {
    vi.resetModules()
    const fresh = await import('../ipfs-node-subsystem.js')
    expect(await fresh.ipfsNodeSecret(PUBLISHING)).toBeUndefined()
    expect(fresh.ipfsNodeKeyStorage()).toBe('unused')
  })
})

describe('what clearing cached data deletes', () => {
  const FILES = ['blocks.db', 'blocks.db-journal', 'blocks.db-wal', 'blocks.db-shm', 'keys.db', 'keys.db-journal', 'keys.db-wal', 'keys.db-shm']

  it('is the block store and its side files, and no file of the keys', () => {
    expect([...IPFS_NODE_KEPT].sort()).toEqual(['blocks.db', 'blocks.db-journal', 'blocks.db-shm', 'blocks.db-wal'])
    expect(IPFS_NODE_KEPT.filter((name) => name.startsWith(KEYS_FILE))).toEqual([])
  })

  it('leaves the keys file, its journal and its lock when the node forgets what it kept', async () => {
    mkdirSync(dataDir, { recursive: true })
    for (const name of FILES) writeFileSync(join(dataDir, name), name)
    mkdirSync(join(dataDir, KEYS_LOCK_DIRECTORY))
    const deps = {
      kind: IPFS_NODE_IDENTITY,
      fork: () => { throw new Error('nothing starts in this test') },
      artifact: async () => ({ ok: true, directory: '/artifact' }),
      files: [],
      apiPortTaken: () => {},
      now: () => 0,
      proxyConfigured: async () => false,
      apiPort: () => 24_242,
      dataDir: () => dataDir,
      componentName: 'ipfs-node',
      sleep: async () => {},
      setTimer: () => {}
    } as unknown as ControllerDeps
    await new LocalNodeController(deps).forget(IPFS_NODE_KEPT)
    expect(readdirSync(dataDir).sort()).toEqual(['keys.db', 'keys.db-journal', 'keys.db-shm', 'keys.db-wal', 'keys.db.lock'])
  })
})
