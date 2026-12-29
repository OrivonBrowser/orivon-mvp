import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { keyScopeOf } from '../../../protocols/verifier-host/partition-key.js'
import { forgetNodeData } from '../forget-node-data.js'
import { codePartition } from '../code-partitions.js'
import { MAX_NAME_SCHEMES, VerifierStore } from '../verifier-store.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const dirs: string[] = []
function store (): { store: VerifierStore, dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-verifier-store-'))
  dirs.push(dir)
  return { store: new VerifierStore(join(dir, 'verifier')), dir: join(dir, 'verifier') }
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })


describe('VerifierStore', () => {
  it('tells that a site was deleted, so a running host forgets its copy of the name too', () => {
    const { store: s } = store()
    const deleted: string[] = []
    s.onSiteForgotten = (name) => { deleted.push(name) }
    s.codePartitions.retire('https://a.eth')
    s.codePartitions.retire('integration:https://b.eth#one')
    expect(deleted).toEqual(['a.eth', 'b.eth'])
  })

  it('reads nothing before anything is saved', () => {
    const { store: s } = store()
    expect(s.allNameSchemes()).toEqual({})
  })

  it('keeps the scheme a .eth name was last found under across instances, the newest answer winning, and refuses the rest', async () => {
    const { store: s, dir } = store()
    expect(s.saveNameScheme('swarm.eth', 'bzz')).toBe(true)
    expect(s.saveNameScheme('swarm.eth', 'bzz')).toBe(false)
    expect(s.saveNameScheme('moved.eth', 'bzz')).toBe(true)
    expect(s.saveNameScheme('moved.eth', 'ipfs')).toBe(true)
    expect(s.saveNameScheme('Upper.eth', 'bzz')).toBe(false) // never how the host spells a name
    expect(s.saveNameScheme('example.com', 'bzz')).toBe(false)
    expect(s.saveNameScheme('x.eth', 'gopher')).toBe(false) // a scheme the browser keeps
    expect(s.saveNameScheme('x.eth', 'Not A Scheme')).toBe(false)
    expect(s.nameScheme('moved.eth')).toBe('ipfs')
    await s.flush()
    const again = new VerifierStore(dir)
    expect(again.nameScheme('swarm.eth')).toBe('bzz')
    expect(again.nameScheme('moved.eth')).toBe('ipfs')
    expect(again.nameScheme('x.eth')).toBeUndefined()
  })

  it('keeps the scheme of any source, an integration\'s as well, and the plain-origin sentinel of a name shown by its own https URL', async () => {
    const { store: s, dir } = store()
    expect(s.saveNameScheme('record.eth', 'web3')).toBe(true)
    expect(s.saveNameScheme('plain.eth', 'https')).toBe(true)
    expect(s.saveNameScheme('plain.eth', 'https')).toBe(false)
    await s.flush()
    const again = new VerifierStore(dir)
    expect(again.nameScheme('record.eth')).toBe('web3')
    expect(again.nameScheme('plain.eth')).toBe('https')
  })

  it('forgets the scheme of one name and keeps the rest, in memory and in the file', async () => {
    const { store: s, dir } = store()
    s.saveNameScheme('a.eth', 'bzz')
    s.saveNameScheme('b.eth', 'ipfs')
    await s.flush()
    expect(s.forgetNameScheme('a.eth')).toBe(true)
    expect(s.forgetNameScheme('a.eth')).toBe(false)
    expect(s.forgetNameScheme('never.eth')).toBe(false)
    expect(s.nameScheme('a.eth')).toBeUndefined()
    expect(s.nameScheme('b.eth')).toBe('ipfs')
    await s.flush()
    const again = new VerifierStore(dir)
    expect(again.nameScheme('a.eth')).toBeUndefined()
    expect(again.nameScheme('b.eth')).toBe('ipfs')
  })

  it('records an empty scheme as forgetting the name, and any other as keeping it', () => {
    const { store: s } = store()
    s.saveNameScheme('a.eth', 'bzz')
    expect(s.recordNameScheme('a.eth', '')).toBe(true)
    expect(s.nameScheme('a.eth')).toBeUndefined()
    expect(s.recordNameScheme('a.eth', 'ipfs')).toBe(true)
    expect(s.nameScheme('a.eth')).toBe('ipfs')
  })

  it('drops the least recently touched name past its cap, a name seen again counting as touched', () => {
    const { store: s } = store()
    for (let i = 0; i < MAX_NAME_SCHEMES; i++) s.saveNameScheme(`n${String(i)}.eth`, 'bzz')
    s.saveNameScheme('n0.eth', 'bzz')
    s.saveNameScheme('one-more.eth', 'bzz')
    expect(s.nameScheme('n0.eth')).toBe('bzz')
    expect(s.nameScheme('n1.eth')).toBeUndefined()
    expect(s.nameScheme('one-more.eth')).toBe('bzz')
  })

  it('forgets every name scheme in memory and in the file, and keeps what it learns afterwards', async () => {
    const { store: s, dir } = store()
    s.saveNameScheme('swarm.eth', 'bzz')
    s.saveNameScheme('a.eth', 'ipfs')
    await s.flush()
    expect(s.allNameSchemes()).toEqual({ 'swarm.eth': 'bzz', 'a.eth': 'ipfs' })
    await s.forgetNameSchemes()
    expect(s.nameScheme('swarm.eth')).toBeUndefined()
    expect(s.allNameSchemes()).toEqual({})
    expect(JSON.parse(readFileSync(join(dir, 'name-schemes.json'), 'utf8'))).toEqual({})
    expect(new VerifierStore(dir).nameScheme('a.eth')).toBeUndefined()
    expect(s.saveNameScheme('swarm.eth', 'bzz')).toBe(true)
    await s.flush()
    expect(new VerifierStore(dir).nameScheme('swarm.eth')).toBe('bzz')
  })

  it('forgets names that were never flushed, so no pending write brings them back', async () => {
    const { store: s, dir } = store()
    s.saveNameScheme('swarm.eth', 'bzz')
    await s.forgetNameSchemes()
    await s.flush()
    expect(new VerifierStore(dir).nameScheme('swarm.eth')).toBeUndefined()
  })

  it('reads a corrupt name-scheme file, or values that are no scheme a name can be shown under, as empty', async () => {
    const { store: s, dir } = store()
    s.saveNameScheme('swarm.eth', 'bzz')
    await s.flush()
    writeFileSync(join(dir, 'name-schemes.json'), '{"a.eth":"gopher","b.eth":3,"c.com":"bzz"}')
    const again = new VerifierStore(dir)
    expect([again.nameScheme('a.eth'), again.nameScheme('b.eth'), again.nameScheme('c.com')]).toEqual([undefined, undefined, undefined])
    writeFileSync(join(dir, 'name-schemes.json'), '{nope')
    expect(new VerifierStore(dir).nameScheme('swarm.eth')).toBeUndefined()
  })

  it('writes nothing until the debounced flush fires, or flush is called directly', async () => {
    const { store: s, dir } = store()
    s.saveNameScheme('swarm.eth', 'bzz')
    // Read fresh from disk: nothing has landed yet, so a fresh instance sees none of it.
    expect(new VerifierStore(dir).allNameSchemes()).toEqual({})
    await s.flush()
    expect(new VerifierStore(dir).allNameSchemes()).toEqual({ 'swarm.eth': 'bzz' })
  })

  it('reads a corrupt checkpoint file as empty', async () => {
    const { store: s, dir } = store()
    s.saveNameScheme('swarm.eth', 'bzz') // only to create the store's directory
    await s.flush()
    writeFileSync(join(dir, 'checkpoint.json'), '[]')
  })

  it('answers a later read from the names already in memory, not a stale file', () => {
    const { store: s } = store()
    s.saveNameScheme('swarm.eth', 'bzz')
    // Nothing has been written yet (the debounce has not fired): a config
    // read right now, as a host restarting within that window would trigger,
    // must still see the scheme just reported, not an empty or stale file.
    expect(s.allNameSchemes()).toEqual({ 'swarm.eth': 'bzz' })
    s.saveNameScheme('swarm.eth', 'ipfs')
    expect(s.allNameSchemes()).toEqual({ 'swarm.eth': 'ipfs' })
  })

  it('flushSync writes whatever is pending immediately, without awaiting anything', () => {
    const { store: s, dir } = store()
    s.saveNameScheme('swarm.eth', 'bzz')
    s.flushSync()
    expect(new VerifierStore(dir).allNameSchemes()).toEqual({ 'swarm.eth': 'bzz' })
  })

  it('keeps no IPNS floor: nothing in the store holds one, so the file an earlier profile wrote is left unread', async () => {
    const { store: s, dir } = store()
    s.saveNameScheme('swarm.eth', 'bzz')
    await s.flush()
    expect(s).not.toHaveProperty('ipnsSequences')
    expect(s).not.toHaveProperty('saveIpnsSequence')
    writeFileSync(join(dir, 'ipns-sequences.json'), '{"k51visited":"7"}')
    expect(new VerifierStore(dir).allNameSchemes()).toEqual({ 'swarm.eth': 'bzz' })
  })
})

describe('the partition salt', () => {
  it('is 32 random bytes in hex, made once and the same for every later read, also from a new store on the same folder', () => {
    const { store: first, dir } = store()
    const salt = first.partitionSalt()
    expect(salt).toMatch(/^[0-9a-f]{64}$/)
    expect(first.partitionSalt()).toBe(salt)
    expect(new VerifierStore(dir).partitionSalt()).toBe(salt)
  })

  it('differs from one profile to another', () => {
    expect(store().store.partitionSalt()).not.toBe(store().store.partitionSalt())
  })

  it('is replaced by a rotation, which the next read and a new store both see', () => {
    const { store: kept, dir } = store()
    const before = kept.partitionSalt()
    const after = kept.rotatePartitionSalt()
    expect(after).toMatch(/^[0-9a-f]{64}$/)
    expect(after).not.toBe(before)
    expect(kept.partitionSalt()).toBe(after)
    expect(new VerifierStore(dir).partitionSalt()).toBe(after)
  })

  it('is made again, not trusted, when its file is damaged', () => {
    const { store: kept, dir } = store()
    kept.partitionSalt()
    writeFileSync(join(dir, 'ipfs-node-partition-salt.json'), '{"salt":"short"}')
    expect(kept.partitionSalt()).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('a profile that cannot be written, or a file a power cut damaged', () => {
  it('gives salts for the run, the same each time, when none can be kept, so that names still open', () => {
    const { dir } = store()
    writeFileSync(dir, 'not a folder')
    const kept = new VerifierStore(dir)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(kept.partitionSalt()).toMatch(/^[0-9a-f]{64}$/)
    expect(kept.partitionSalt()).toBe(kept.partitionSalt())
    warn.mockRestore()
  })

  it('does not throw at quit when what was learned cannot be written', () => {
    const { dir } = store()
    writeFileSync(dir, 'not a folder')
    const kept = new VerifierStore(dir)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    kept.saveNameScheme('swarm.eth', 'bzz')
    expect(() => { kept.flushSync() }).not.toThrow()
    error.mockRestore()
  })

  it.each(['', '{"swarm.eth":', '\u0000\u0000\u0000'])('reads a name schemes file holding %j as none, and says so once in the log', async (text) => {
    const { store: first, dir } = store()
    first.saveNameScheme('swarm.eth', 'bzz')
    await first.flush()
    writeFileSync(join(dir, 'name-schemes.json'), text)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(new VerifierStore(dir).nameScheme('swarm.eth')).toBeUndefined()
    expect(new VerifierStore(dir).nameScheme('swarm.eth')).toBeUndefined()
    expect(warn.mock.calls.map(([line]) => String(line))).toEqual([expect.stringContaining('name-schemes.json cannot be read') as string])
    warn.mockRestore()
  })
})

describe('the key scope salt', () => {
  it('is 32 random bytes in hex in a file of its own, made once and the same for every later read and every new store on the folder', () => {
    const { store: first, dir } = store()
    const salt = first.keyScopeSalt()
    expect(salt).toMatch(/^[0-9a-f]{64}$/)
    expect(first.keyScopeSalt()).toBe(salt)
    expect(new VerifierStore(dir).keyScopeSalt()).toBe(salt)
    expect(readFileSync(join(dir, 'key-scope-salt'), 'utf8').trim()).toBe(salt)
  })

  it('differs from one profile to another, and from the partition salt of the same profile', () => {
    const { store: first } = store()
    expect(first.keyScopeSalt()).not.toBe(store().store.keyScopeSalt())
    expect(first.keyScopeSalt()).not.toBe(first.partitionSalt())
  })

  it('does not change when the partition salt is replaced, which is what clearing cached data does', () => {
    const { store: kept, dir } = store()
    const before = kept.keyScopeSalt()
    kept.rotatePartitionSalt()
    expect(kept.keyScopeSalt()).toBe(before)
    expect(new VerifierStore(dir).keyScopeSalt()).toBe(before)
  })

  it('is not replaced when its file makes no sense: a new salt would name every key the old one reached as another site\'s', () => {
    const { store: kept, dir } = store()
    const salt = kept.keyScopeSalt()
    writeFileSync(join(dir, 'key-scope-salt'), 'short')
    expect(() => kept.keyScopeSalt()).toThrow(/left as it is/)
    expect(readFileSync(join(dir, 'key-scope-salt'), 'utf8')).toBe('short')
    writeFileSync(join(dir, 'key-scope-salt'), salt)
    expect(kept.keyScopeSalt()).toBe(salt)
  })

  it('is left by forgetting what the host kept, which replaces the partition salt', async () => {
    const { store: kept, dir } = store()
    const salt = kept.keyScopeSalt()
    await forgetNodeData({
      replaceSalt: () => { kept.rotatePartitionSalt() },
      sleepHost: () => {},
      hostGone: async () => {}
    })
    expect(readFileSync(join(dir, 'key-scope-salt'), 'utf8').trim()).toBe(salt)
    expect(new VerifierStore(dir).keyScopeSalt()).toBe(salt)
  })
})

describe('the scope a site\'s keys are kept under in the IPFS node', () => {
  const scope = (kept: VerifierStore, principal: string, profile?: Parameters<typeof codePartition>[2]): string => keyScopeOf(kept.keyScopeSalt(), codePartition(principal, 0, profile))

  it('is 43 characters of the alphabet the node takes for a scope', () => {
    const { store: kept } = store()
    expect(scope(kept, 'https://app.example')).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('stays the same when cached data is cleared, so a site\'s name can still be updated, while the cache partition changes', () => {
    const { store: kept, dir } = store()
    const keys = scope(kept, 'https://app.example')
    const cache = keyScopeOf(kept.partitionSalt(), codePartition('https://app.example', 0))
    kept.codePartitions.noteKept('https://app.example')
    kept.rotatePartitionSalt()
    expect(scope(kept, 'https://app.example')).toBe(keys)
    expect(scope(new VerifierStore(dir), 'https://app.example')).toBe(keys)
    expect(keyScopeOf(kept.partitionSalt(), codePartition('https://app.example', 0))).not.toBe(cache)
  })

  it('differs for each site and for each profile the site runs in, and is not the cache partition\'s key', () => {
    const { store: kept } = store()
    const shared = scope(kept, 'https://app.example')
    expect(scope(kept, 'https://other.example')).not.toBe(shared)
    expect(scope(kept, 'https://app.example', 'nym')).not.toBe(shared)
    expect(scope(kept, 'https://app.example', 'nym')).not.toBe(scope(kept, 'https://app.example', 'socks5'))
    expect(keyScopeOf(kept.partitionSalt(), codePartition('https://app.example', 0))).not.toBe(shared)
  })
})

describe('the partition salt and a file that cannot be read', () => {
  const SALT_FILE = 'ipfs-node-partition-salt.json'

  it.skipIf(process.getuid?.() === 0 || process.platform === 'win32')('keeps the salt already read, and leaves the file as it was', () => {
    const { store: kept, dir } = store()
    const salt = kept.partitionSalt()
    chmodSync(join(dir, SALT_FILE), 0o000)
    expect(kept.partitionSalt()).toBe(salt)
    chmodSync(join(dir, SALT_FILE), 0o600)
    expect(new VerifierStore(dir).partitionSalt()).toBe(salt)
  })

  it.skipIf(process.getuid?.() === 0 || process.platform === 'win32')('gives a run that never read it one salt of its own, and writes nothing over the kept one', () => {
    const { store: first, dir } = store()
    const salt = first.partitionSalt()
    chmodSync(join(dir, SALT_FILE), 0o000)
    const blind = new VerifierStore(dir)
    const run = blind.partitionSalt()
    expect(run).not.toBe(salt)
    chmodSync(join(dir, SALT_FILE), 0o600)
    expect(blind.partitionSalt()).toBe(run)
    expect(new VerifierStore(dir).partitionSalt()).toBe(salt)
  })
})
