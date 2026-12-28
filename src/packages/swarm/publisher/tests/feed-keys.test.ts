import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { feedOwnerOf } from '../../library/feed-update.js'
import { forgetNodeData } from '../../../../main/verifier/forget-node-data.js'
import { SESSION_ONLY_STORAGE } from '../../../../main/keyring/seed-store.js'
import { createFakeKeyring } from '../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../main/keyring/credential-vault.js'
import { MAX_FEEDS_PER_CALLER } from '../feed-limits.js'
import { createFeedKeys, feedIdOf } from '../feed-keys.js'
import type { FeedVault } from '../feed-keys.js'

const SITE = 'code:https://garden.example'
const OTHER = 'code:https://shop.example'
let dir: string
let path: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-feed-keys-'))
  path = join(dir, 'swarm-feed-keys.json')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const sealedVault = (): FeedVault => createCredentialVault({ path, storage: createFakeKeyring() })

describe('the key of a site\'s feed', () => {
  it('is made once for a caller and a label, and found again as the same feed', async () => {
    const keys = createFeedKeys(sealedVault())
    const made = await keys.create(SITE, 'site')
    expect(made.state).toBe('ok')
    if (made.state !== 'ok') return
    expect(made.made).toBe(true)
    expect(made.record.key).toHaveLength(32)
    expect(made.record.owner).toBe(feedOwnerOf(made.record.key))
    expect(made.record.topic).toMatch(/^[0-9a-f]{64}$/)
    expect(made.record.next).toBe(0n)
    const again = await keys.create(SITE, 'site')
    expect(again.state === 'ok' && again.made).toBe(false)
    expect(again.state === 'ok' && again.record.owner).toBe(made.record.owner)
    const found = await keys.find(SITE, 'site')
    expect(found.state === 'ok' && found.record.topic).toBe(made.record.topic)
  })

  it('is another key for another label and for another caller', async () => {
    const keys = createFeedKeys(sealedVault())
    const [a, b, c] = [await keys.create(SITE, 'a'), await keys.create(SITE, 'b'), await keys.create(OTHER, 'a')]
    const owners = [a, b, c].map((each) => each.state === 'ok' ? each.record.owner : '')
    expect(new Set(owners).size).toBe(3)
    expect((await keys.find(OTHER, 'b')).state).toBe('none')
  })

  it('is kept sealed: the file holds no key, no owner, no topic and no label, and the next run reads the same feed', async () => {
    const first = await createFeedKeys(sealedVault()).create(SITE, 'secret-label')
    if (first.state !== 'ok') throw new Error('not made')
    const onDisk = readFileSync(path, 'utf8')
    expect(onDisk).not.toContain(Buffer.from(first.record.key).toString('hex'))
    expect(onDisk).not.toContain(first.record.owner)
    expect(onDisk).not.toContain(first.record.topic)
    expect(onDisk).not.toContain('secret-label')
    expect(onDisk).not.toContain(SITE)
    const next = await createFeedKeys(sealedVault()).find(SITE, 'secret-label')
    expect(next.state === 'ok' && Buffer.from(next.record.key).toString('hex')).toBe(Buffer.from(first.record.key).toString('hex'))
    expect(next.state === 'ok' && next.record.sealed).toBe(true)
  })

  it('is kept for this run only, and says so, where no secret store is behind the vault', async () => {
    const keys = createFeedKeys(createCredentialVault({ path, storage: SESSION_ONLY_STORAGE }))
    const made = await keys.create(SITE, 'site')
    expect(made.state === 'ok' && made.record.sealed).toBe(false)
    expect((await keys.find(SITE, 'site')).state).toBe('ok')
    expect((await createFeedKeys(createCredentialVault({ path, storage: SESSION_ONLY_STORAGE })).find(SITE, 'site')).state).toBe('none')
  })

  it('cannot be made when the vault cannot keep it', async () => {
    const full: FeedVault = { ...sealedVault(), put: async () => false }
    expect((await createFeedKeys(full).create(SITE, 'site')).state).toBe('failed')
  })
})

describe('how many feeds a caller may have', () => {
  it('stops at the bound: the next label is refused and no key is made, while a feed it already has is still found', async () => {
    const vault = sealedVault()
    const keys = createFeedKeys(vault)
    for (let i = 0; i < MAX_FEEDS_PER_CALLER; i += 1) expect((await keys.create(SITE, `feed-${String(i)}`)).state).toBe('ok')
    expect((await keys.create(SITE, 'one-more')).state).toBe('full')
    expect(await keys.count(SITE)).toBe(MAX_FEEDS_PER_CALLER)
    expect((await keys.find(SITE, 'one-more')).state).toBe('none')
    const again = await keys.create(SITE, 'feed-0')
    expect(again.state === 'ok' && again.made).toBe(false)
    expect((await createFeedKeys(sealedVault()).create(SITE, 'one-more')).state).toBe('full')
  })

  it('is the caller\'s alone: another caller still makes its own', async () => {
    const keys = createFeedKeys(sealedVault())
    for (let i = 0; i < MAX_FEEDS_PER_CALLER; i += 1) await keys.create(SITE, `feed-${String(i)}`)
    expect((await keys.create(OTHER, 'site')).state).toBe('ok')
  })

  it('counts a key it cannot read, which is a feed the caller has', async () => {
    const vault = sealedVault()
    const keys = createFeedKeys(vault)
    for (let i = 0; i < MAX_FEEDS_PER_CALLER - 1; i += 1) await keys.create(SITE, `feed-${String(i)}`)
    await vault.put(feedIdOf(SITE, 'later'), 'a record from a later version')
    expect((await keys.create(SITE, 'one-more')).state).toBe('full')
  })

  it('is not passed by many made at once', async () => {
    const keys = createFeedKeys(sealedVault())
    const made = await Promise.all(Array.from({ length: MAX_FEEDS_PER_CALLER + 4 }, async (_, i) => (await keys.create(SITE, `feed-${String(i)}`)).state))
    expect(made.filter((state) => state === 'ok')).toHaveLength(MAX_FEEDS_PER_CALLER)
    expect(made.filter((state) => state === 'full')).toHaveLength(4)
    expect(await keys.count(SITE)).toBe(MAX_FEEDS_PER_CALLER)
  })

  it('makes one key when the same label is made at once', async () => {
    const keys = createFeedKeys(sealedVault())
    const both = await Promise.all([keys.create(SITE, 'site'), keys.create(SITE, 'site')])
    expect(both.map((each) => each.state === 'ok' && each.made).sort()).toEqual([false, true])
    expect(both[0]?.state === 'ok' && both[0].record.owner).toBe(both[1]?.state === 'ok' ? both[1].record.owner : undefined)
  })
})

describe('the index of the next update', () => {
  it('follows each update, never goes back, and survives a restart with the key', async () => {
    const keys = createFeedKeys(sealedVault())
    await keys.create(SITE, 'site')
    expect(await keys.advance(SITE, 'site', 0n)).toBe(true)
    expect(await keys.advance(SITE, 'site', 1n)).toBe(true)
    expect(await keys.advance(SITE, 'site', 0n)).toBe(true)
    const next = await createFeedKeys(sealedVault()).find(SITE, 'site')
    expect(next.state === 'ok' && next.record.next).toBe(2n)
  })

  it('notes an update as pending until it is recorded as written, and a restart still sees it pending', async () => {
    const keys = createFeedKeys(sealedVault())
    await keys.create(SITE, 'site')
    expect(await keys.markPending(SITE, 'site', 0n)).toBe(true)
    const pending = await createFeedKeys(sealedVault()).find(SITE, 'site')
    expect(pending.state === 'ok' && pending.record.pending).toBe(0n)
    expect(await keys.advance(SITE, 'site', 0n)).toBe(true)
    const written = await createFeedKeys(sealedVault()).find(SITE, 'site')
    expect(written.state === 'ok' && written.record.pending).toBeUndefined()
    expect(written.state === 'ok' && written.record.next).toBe(1n)
  })

  it('clears what was pending when the network says where the feed ends', async () => {
    const keys = createFeedKeys(sealedVault())
    await keys.create(SITE, 'site')
    await keys.markPending(SITE, 'site', 4n)
    await keys.setNext(SITE, 'site', 6n)
    const found = await keys.find(SITE, 'site')
    expect(found.state === 'ok' && [found.record.pending, found.record.next]).toEqual([undefined, 6n])
  })

  it('records the manifest of the feed once it is posted', async () => {
    const keys = createFeedKeys(sealedVault())
    await keys.create(SITE, 'site')
    await keys.setManifest(SITE, 'site', 'ab'.repeat(32))
    const found = await createFeedKeys(sealedVault()).find(SITE, 'site')
    expect(found.state === 'ok' && found.record.manifest).toBe('ab'.repeat(32))
  })

  it('lists the manifests of the feeds a caller made and no other caller\'s, and none that is not posted yet', async () => {
    const keys = createFeedKeys(sealedVault())
    await keys.create(SITE, 'site')
    await keys.create(SITE, 'blog')
    await keys.create(OTHER, 'shop')
    await keys.setManifest(SITE, 'site', 'ab'.repeat(32))
    await keys.setManifest(OTHER, 'shop', 'cd'.repeat(32))
    expect(await keys.manifests(SITE)).toEqual(['ab'.repeat(32)])
    expect(await keys.manifests(OTHER)).toEqual(['cd'.repeat(32)])
    expect(await keys.manifests('code:https://nobody.example')).toEqual([])
  })

  it('is set to a given index when the state was lost and the network says where the feed ends', async () => {
    const keys = createFeedKeys(sealedVault())
    await keys.create(SITE, 'site')
    expect(await keys.setNext(SITE, 'site', 7n)).toBe(true)
    const found = await keys.find(SITE, 'site')
    expect(found.state === 'ok' && found.record.next).toBe(7n)
    expect(await keys.setNext(SITE, 'site', 3n)).toBe(true)
    expect((await keys.find(SITE, 'site')).state === 'ok' && (await keys.find(SITE, 'site') as { record: { next: bigint } }).record.next).toBe(3n)
  })
})

describe('a record this version cannot read', () => {
  async function plant (secret: string): Promise<{ vault: FeedVault, id: string }> {
    const vault = sealedVault()
    const id = feedIdOf(SITE, 'site')
    await vault.put(id, secret)
    return { vault, id }
  }

  it('is unreadable, never signs, is never replaced by feedCreate and keeps its bytes', async () => {
    for (const secret of ['not json', JSON.stringify({ v: 2, key: 'ab'.repeat(32) }), JSON.stringify({ v: 1, key: 'zz', topic: 'cd'.repeat(32), next: 0 }), JSON.stringify({ v: 1, key: 'ab'.repeat(32), topic: 'cd', next: 0 }), JSON.stringify({ v: 1, key: 'ab'.repeat(32), topic: 'cd'.repeat(32), next: -1 }), JSON.stringify({ v: 1, key: 'ab'.repeat(32), topic: 'cd'.repeat(32), next: 0, pending: 'x' }), JSON.stringify([1])]) {
      const { vault, id } = await plant(secret)
      const keys = createFeedKeys(vault)
      expect((await keys.find(SITE, 'site')).state, secret).toBe('unreadable')
      expect((await keys.create(SITE, 'site')).state, secret).toBe('unreadable')
      expect(await keys.advance(SITE, 'site', 0n)).toBe(false)
      expect(await keys.markPending(SITE, 'site', 0n)).toBe(false)
      expect(await keys.setNext(SITE, 'site', 4n)).toBe(false)
      expect(await keys.setManifest(SITE, 'site', 'ab'.repeat(32))).toBe(false)
      expect(await vault.get(id)).toBe(secret)
      await vault.remove(id)
    }
  })

  it('is also unreadable when the secret store holds it and will not give it back', async () => {
    const vault: FeedVault = { ...sealedVault(), has: () => true, get: async () => undefined, read: async () => ({ state: 'unreadable' }), ids: () => [feedIdOf(SITE, 'site')] }
    const keys = createFeedKeys(vault)
    expect((await keys.find(SITE, 'site')).state).toBe('unreadable')
    expect((await keys.create(SITE, 'site')).state).toBe('unreadable')
  })

  it('is unreadable over the browser\'s own vault when its keyring answers and cannot open the record, and refused when it does not answer, and makes no key either time', async () => {
    const made = await createFeedKeys(sealedVault()).create(SITE, 'site')
    expect(made.state).toBe('ok')
    const sealedBytes = readFileSync(path, 'utf8')
    // A keyring that cannot decrypt what is kept: it says it is up (the record is the trouble) or that it is not (the read is asked again).
    const failing = (up: boolean): ReturnType<typeof createFakeKeyring> => ({ ...createFakeKeyring(), isAsyncEncryptionAvailable: async () => up, decryptStringAsync: async () => { throw new Error('could not decrypt') } })
    for (const [up, state] of [[true, 'unreadable'], [false, 'refused']] as const) {
      const keys = createFeedKeys(createCredentialVault({ path, storage: failing(up) }))
      expect(await keys.find(SITE, 'site')).toMatchObject({ state })
      expect(await keys.create(SITE, 'site')).toMatchObject({ state })
      expect(readFileSync(path, 'utf8')).toBe(sealedBytes)
    }
  })

  it('is refused, and neither unreadable nor none, when the vault says the browser refused the read, and replaces nothing', async () => {
    const vault: FeedVault = { ...sealedVault(), has: () => true, get: async () => undefined, read: async () => ({ state: 'refused' }), ids: () => [feedIdOf(SITE, 'site')] }
    const keys = createFeedKeys(vault)
    expect(await keys.find(SITE, 'site')).toEqual({ state: 'refused' })
    expect(await keys.create(SITE, 'site')).toEqual({ state: 'refused' })
    // A write that starts from a record the browser would not read is told as refused, never as a record that could not be written, and writes nothing.
    expect(await keys.advance(SITE, 'site', 0n)).toBe('refused')
    expect(await keys.markPending(SITE, 'site', 0n)).toBe('refused')
    expect(await keys.setNext(SITE, 'site', 4n)).toBe('refused')
    expect(await keys.setManifest(SITE, 'site', 'ab'.repeat(32))).toBe('refused')
    expect(await keys.manifests(SITE)).toEqual([])
  })

  it('keeps a key it made without reading it back, so a read the browser refuses just after the put does not unmake it', async () => {
    const inner = sealedVault()
    let armed = false
    const vault: FeedVault = {
      ...inner,
      put: async (id, secret) => { const kept = await inner.put(id, secret); armed = kept; return kept },
      read: async (id) => armed ? { state: 'refused' } : await inner.read(id)
    }
    const keys = createFeedKeys(vault)
    const made = await keys.create(SITE, 'site')
    expect(made).toMatchObject({ state: 'ok', made: true })
    expect(await keys.find(SITE, 'site')).toEqual({ state: 'refused' })
    armed = false
    const found = await keys.find(SITE, 'site')
    expect(found.state === 'ok' && made.state === 'ok' && found.record.owner === made.record.owner).toBe(true)
    expect(await keys.create(SITE, 'site')).toMatchObject({ state: 'ok', made: false })
  })

  it('carries the members it does not know when it writes the ones it does', async () => {
    const keys = createFeedKeys(sealedVault())
    const made = await keys.create(SITE, 'site')
    if (made.state !== 'ok') throw new Error('not made')
    const vault = sealedVault()
    const id = feedIdOf(SITE, 'site')
    const record = JSON.parse(await vault.get(id) ?? '{}') as Record<string, unknown>
    await vault.put(id, JSON.stringify({ ...record, later: { kept: 'yes' } }))
    await createFeedKeys(vault).advance(SITE, 'site', 4n)
    const after = JSON.parse(await vault.get(id) ?? '{}') as Record<string, unknown>
    expect(after['later']).toEqual({ kept: 'yes' })
    expect(after['next']).toBe(5)
  })
})

describe('forgetting the feeds of a site', () => {
  it('removes every key of that caller, readable or not, and no other caller\'s, across a restart', async () => {
    const vault = sealedVault()
    const keys = createFeedKeys(vault)
    await keys.create(SITE, 'a')
    await keys.create(SITE, 'b')
    await keys.create(OTHER, 'a')
    await vault.put(feedIdOf(SITE, 'c'), 'a record from a later version')
    expect(await keys.count(SITE)).toBe(3)
    expect(await keys.dropCaller(SITE)).toBe(3)
    const restarted = createFeedKeys(sealedVault())
    expect(await restarted.count(SITE)).toBe(0)
    expect((await restarted.find(SITE, 'a')).state).toBe('none')
    expect((await restarted.find(OTHER, 'a')).state).toBe('ok')
  })

  it('removes what the caller may spend with its keys, and no other caller\'s, across a restart', async () => {
    const vault = sealedVault()
    const keys = createFeedKeys(vault)
    await keys.create(SITE, 'a')
    await keys.stamp(SITE, 'ab'.repeat(32), 1_700_000_000_000)
    await keys.stamp(OTHER, 'ab'.repeat(32), 1_700_000_000_000)
    expect(await keys.count(SITE)).toBe(1)
    expect(await keys.dropCaller(SITE)).toBe(1)
    expect(sealedVault().ids()).toHaveLength(1)
  })

  it('throws when a key could not be removed, and has removed the rest', async () => {
    const vault = sealedVault()
    const keys = createFeedKeys(vault)
    await keys.create(SITE, 'a')
    await keys.create(SITE, 'b')
    const stuck = feedIdOf(SITE, 'a')
    const failing: FeedVault = { ...vault, remove: async (id) => { if (id === stuck) throw new Error('disk'); await vault.remove(id) } }
    await expect(createFeedKeys(failing).dropCaller(SITE)).rejects.toThrow()
    expect(vault.has(feedIdOf(SITE, 'b'))).toBe(false)
    expect(vault.has(stuck)).toBe(true)
  })

  it('is not done by Clear cached data: the partition salt is replaced, and every feed key stays and still signs', async () => {
    const keys = createFeedKeys(sealedVault())
    const made = await keys.create(SITE, 'site')
    await keys.advance(SITE, 'site', 2n)
    await forgetNodeData({ replaceSalt: () => {}, sleepHost: () => {}, hostGone: async () => {} })
    const after = createFeedKeys(sealedVault())
    const found = await after.find(SITE, 'site')
    expect(found.state === 'ok' && found.record.owner).toBe(made.state === 'ok' ? made.record.owner : undefined)
    expect(found.state === 'ok' && found.record.next).toBe(3n)
    expect(await after.count(SITE)).toBe(1)
  })

  it('counts only the keys of the caller named', async () => {
    const keys = createFeedKeys(sealedVault())
    await keys.create(SITE, 'a')
    await keys.create(OTHER, 'a')
    expect(await keys.count(SITE)).toBe(1)
    expect(await keys.count('code:https://nobody.example')).toBe(0)
  })
})

describe('two changes of one feed\'s record at once', () => {
  it('keeps both: the manifest recorded while an update is noted does not undo the note', async () => {
    const inner = sealedVault()
    const slow: FeedVault = { ...inner, put: async (id, secret) => { await new Promise((resolve) => setTimeout(resolve, 5)); return await inner.put(id, secret) } }
    const keys = createFeedKeys(slow)
    await keys.create(SITE, 'site')
    await keys.advance(SITE, 'site', 0n)
    await Promise.all([keys.advance(SITE, 'site', 1n), keys.setManifest(SITE, 'site', 'ab'.repeat(32))])
    const found = await keys.find(SITE, 'site')
    expect(found.state === 'ok' && { next: found.record.next, manifest: found.record.manifest }).toEqual({ next: 2n, manifest: 'ab'.repeat(32) })
  })
})
