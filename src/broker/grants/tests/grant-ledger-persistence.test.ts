// Split out of grant-ledger.test.ts (code-guidelines.md Rule 2) once A23's
// own suite pushed that file past the 800-line test limit -- the grant
// persistence, hydration and revocation behaviour is its own concern,
// distinct from the version-floor/rollback-acknowledgement suites that
// stayed behind.

import { describe, expect, it } from 'vitest'
import { GrantLedger } from '../grant-ledger.js'
import { memoryLedgerStorage } from '../../tests/index.test-helpers.js'
import type { LedgerStorage } from '../ledger-storage.js'
import type { Manifest } from '../../../contracts/index.js'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBroker } from '../../index.js'
import { nodeLedgerStorage } from '../node-ledger-storage.js'
import { baseDeps } from '../../tests/index.test-helpers.js'
import { originHash } from '../origin-hash.js'

const APP = 'https://app.example'

/** A minimal, valid Manifest -- only `version`/`capabilities` vary per call. */
function manifestWith (version: string): Manifest {
  return { orivonApiVersion: 0, id: 'app.test', name: 'Test', version, entry: 'index.html', capabilities: {} }
}

/** A LedgerStorage double whose write always fails, matching grant-ledger.test.ts's own copy of the same idiom. */
function throwingLedgerStorage (): LedgerStorage {
  return {
    readVersionFloor: () => undefined,
    writeVersionFloor: () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }) },
    deleteVersionFloor: () => {},
    readAcknowledgedRollbackVersion: () => undefined,
    writeAcknowledgedRollbackVersion: () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }) },
    deleteAcknowledgedRollbackVersion: () => {},
    readGrants: () => undefined,
    writeGrants: () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }) },
    deleteGrants: () => {},
    listPersistedOrigins: () => [],
    readPersistedApp: () => undefined,
    readDeclinedCapabilities: () => undefined,
    writeDeclinedCapabilities: () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }) },
    deleteDeclinedCapabilities: () => {},
    readPickedPaths: () => undefined,
    writePickedPaths: () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }) },
    deletePickedPaths: () => {}
  }
}

/** A LedgerStorage double whose GRANTS write alone fails -- floor/rollback writes succeed, so `registerApp` never throws before a test reaches the grant/revoke call it actually means to exercise. */
function throwingGrantsLedgerStorage (): LedgerStorage {
  const storage = memoryLedgerStorage()
  return { ...storage, writeGrants: () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }) } }
}

// A23: "a grant lasts until the user revokes it" -- until now, GrantLedger
// persisted the version floor and the rollback acknowledgement but never the
// grants themselves. Same "a new GrantLedger stands in for a restart" idiom
// grant-ledger.test.ts's own A57 suite established.
describe('GrantLedger -- grant persistence (A23)', () => {
  function manifestFor (capabilities: Manifest['capabilities']): Manifest {
    return { ...manifestWith('1.0.0'), capabilities }
  }

  it('with no LedgerStorage supplied, behaves exactly as before -- in-memory only', () => {
    const ledger = new GrantLedger()
    ledger.registerApp(APP, manifestFor({ fs: { quotaBytes: 1 } }))
    ledger.grant(APP, 'fs', [], 0)

    expect(ledger.grantsFor(APP)).toHaveLength(1)
  })

  it('granting through the ledger persists via the injected storage', () => {
    const storage = memoryLedgerStorage()
    const ledger = new GrantLedger(storage)
    ledger.registerApp(APP, manifestFor({ fs: { quotaBytes: 1 } }))

    ledger.grant(APP, 'fs', [], 1234)

    expect(storage.grants.get(APP)).toEqual({ fs: { patterns: [], grantedAt: 1234 } })
  })

  it('a grant persisted before this GrantLedger existed is restored once the covering manifest is registered -- simulates surviving a restart', () => {
    const storage = memoryLedgerStorage()
    const before = new GrantLedger(storage)
    before.registerApp(APP, manifestFor({ net: { tcp: { connect: ['api.example.com:443'] } } }))
    before.grant(APP, 'tcp.connect', ['api.example.com:443'], 999)

    const after = new GrantLedger(storage) // the "restart"
    after.registerApp(APP, manifestFor({ net: { tcp: { connect: ['api.example.com:443'] } } }))

    const restored = after.currentGrant(APP, 'tcp.connect')
    expect(restored?.patterns).toEqual(['api.example.com:443'])
    expect(restored?.grantedAt).toBe(999)
  })

  it('persists a local file\'s grants like a website\'s, and restores them only through registerApp', () => {
    const FILE = 'file:///home/u/notes/app.html'
    const storage = memoryLedgerStorage()
    const before = new GrantLedger(storage)
    before.registerApp(FILE, manifestFor({ fs: { quotaBytes: 1 } }))
    before.grant(FILE, 'fs', [], 77)
    expect(storage.grants.get(FILE)).toEqual({ fs: { patterns: [], grantedAt: 77 } })

    const after = new GrantLedger(storage) // the "restart"
    expect(after.grantsFor(FILE)).toEqual([])
    expect(after.currentGrant(FILE, 'fs')).toBeUndefined()

    after.registerApp(FILE, manifestFor({ fs: { quotaBytes: 1 } }))
    expect(after.currentGrant(FILE, 'fs')?.grantedAt).toBe(77)
    expect(after.currentGrant('file:///home/u/notes/other.html', 'fs')).toBeUndefined()
  })

  // The security core of the whole feature: a restored grant is re-checked
  // against the manifest in force NOW, not the one in force when it was
  // granted. A narrowed manifest must not let the old, wider grant come back.
  it('does NOT restore a persisted grant whose patterns no longer fit the current (narrowed) manifest', () => {
    const storage = memoryLedgerStorage()
    const before = new GrantLedger(storage)
    before.registerApp(APP, manifestFor({ net: { tcp: { connect: ['*:*'] } } }))
    before.grant(APP, 'tcp.connect', ['*:*'], 1)

    const after = new GrantLedger(storage) // the "restart"
    after.registerApp(APP, manifestFor({ net: { tcp: { connect: ['api.example.com:443'] } } })) // narrowed

    expect(after.currentGrant(APP, 'tcp.connect')).toBeUndefined()
  })

  it('does NOT restore a persisted grant for a capability the current manifest no longer declares at all', () => {
    const storage = memoryLedgerStorage()
    const before = new GrantLedger(storage)
    before.registerApp(APP, manifestFor({ fs: { quotaBytes: 1 } }))
    before.grant(APP, 'fs', [], 1)

    const after = new GrantLedger(storage) // the "restart"
    after.registerApp(APP, manifestFor({})) // fs dropped entirely

    expect(after.currentGrant(APP, 'fs')).toBeUndefined()
  })

  it('mints a fresh GrantId for a restored grant rather than reusing the one from the session that created it', () => {
    const storage = memoryLedgerStorage()
    const before = new GrantLedger(storage)
    before.registerApp(APP, manifestFor({ fs: { quotaBytes: 1 } }))
    const { record: original } = before.grant(APP, 'fs', [], 1)

    const after = new GrantLedger(storage)
    after.registerApp(APP, manifestFor({ fs: { quotaBytes: 1 } }))

    expect(after.currentGrant(APP, 'fs')?.id).not.toBe(original.id)
  })

  // The other half of the exit criterion: "a revoked grant stays revoked
  // across the same cycle."
  it('revoking deletes the persisted grant, so a fresh GrantLedger (simulating a restart) does not restore it', () => {
    const storage = memoryLedgerStorage()
    const before = new GrantLedger(storage)
    before.registerApp(APP, manifestFor({ fs: { quotaBytes: 1 } }))
    const { record } = before.grant(APP, 'fs', [], 1)

    before.revoke(APP, record.id)

    const after = new GrantLedger(storage) // the "restart"
    after.registerApp(APP, manifestFor({ fs: { quotaBytes: 1 } }))
    expect(after.currentGrant(APP, 'fs')).toBeUndefined()
  })

  it('revoking one capability does not disturb another capability\'s persisted grant', () => {
    const storage = memoryLedgerStorage()
    const before = new GrantLedger(storage)
    before.registerApp(APP, manifestFor({ fs: { quotaBytes: 1 }, id: { curves: ['secp256k1'] } }))
    const { record: fsGrant } = before.grant(APP, 'fs', [], 1)
    before.grant(APP, 'id', [], 2)

    before.revoke(APP, fsGrant.id)

    const after = new GrantLedger(storage)
    after.registerApp(APP, manifestFor({ fs: { quotaBytes: 1 }, id: { curves: ['secp256k1'] } }))
    expect(after.currentGrant(APP, 'fs')).toBeUndefined()
    expect(after.currentGrant(APP, 'id')).toBeDefined()
  })

  it('re-granting the same capability persists the replacement, not the original', () => {
    const storage = memoryLedgerStorage()
    const ledger = new GrantLedger(storage)
    ledger.registerApp(APP, manifestFor({ net: { tcp: { connect: ['*:*'] } } }))
    ledger.grant(APP, 'tcp.connect', ['api.example.com:443'], 1)

    ledger.grant(APP, 'tcp.connect', ['other.example:443'], 2)

    expect(storage.grants.get(APP)).toEqual({ 'tcp.connect': { patterns: ['other.example:443'], grantedAt: 2 } })
  })

  it('hydration happens only once per session -- a later registerApp call does not resurrect an in-session revoke', () => {
    const storage = memoryLedgerStorage()
    storage.grants.set(APP, { fs: { patterns: [], grantedAt: 1 } })
    const ledger = new GrantLedger(storage)
    ledger.registerApp(APP, manifestFor({ fs: { quotaBytes: 1 } })) // hydrates and restores fs
    const restored = ledger.currentGrant(APP, 'fs')
    expect(restored).toBeDefined()
    ledger.revoke(APP, restored!.id)

    ledger.registerApp(APP, manifestFor({ fs: { quotaBytes: 1 } })) // a reload -- must not re-hydrate

    expect(ledger.currentGrant(APP, 'fs')).toBeUndefined()
  })

  it('two origins persist and hydrate independently', () => {
    const storage = memoryLedgerStorage()
    const before = new GrantLedger(storage)
    before.registerApp(APP, manifestFor({ fs: { quotaBytes: 1 } }))
    before.grant(APP, 'fs', [], 1)
    before.registerApp('https://other.example', manifestFor({ id: { curves: ['secp256k1'] } }))
    before.grant('https://other.example', 'id', [], 2)

    const after = new GrantLedger(storage)
    after.registerApp(APP, manifestFor({ fs: { quotaBytes: 1 } }))
    after.registerApp('https://other.example', manifestFor({ id: { curves: ['secp256k1'] } }))

    expect(after.currentGrant(APP, 'fs')).toBeDefined()
    expect(after.currentGrant(APP, 'id')).toBeUndefined()
    expect(after.currentGrant('https://other.example', 'id')).toBeDefined()
    expect(after.currentGrant('https://other.example', 'fs')).toBeUndefined()
  })
})

// T13c, the same rule the version floor and the rollback acknowledgement
// already honour: never persist authority for a loopback, `file:` or
// plain-http origin -- a developer server on that port next is not the
// origin the user actually granted anything to.
describe('GrantLedger -- grants on non-persistable origins never touch disk (A23/T13c)', () => {
  it.each([
    'http://127.0.0.1:8080',
    'http://[::1]:9000',
    'http://localhost:3000',
    'http://app.example'
  ])('%s: granting works normally in-memory but writes nothing to storage', (origin) => {
    const storage = memoryLedgerStorage()
    const ledger = new GrantLedger(storage)
    ledger.registerApp(origin, { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })

    ledger.grant(origin, 'fs', [], 1)

    expect(ledger.currentGrant(origin, 'fs')).toBeDefined() // still works in-memory
    expect(storage.grants.has(origin)).toBe(false) // never written
  })

  it('a non-persistable origin\'s grant does not survive a simulated restart -- it was never on disk to hydrate from', () => {
    const storage = memoryLedgerStorage()
    const before = new GrantLedger(storage)
    before.registerApp('http://127.0.0.1:8080', { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })
    before.grant('http://127.0.0.1:8080', 'fs', [], 1)

    const after = new GrantLedger(storage) // the "restart"
    after.registerApp('http://127.0.0.1:8080', { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })
    expect(after.currentGrant('http://127.0.0.1:8080', 'fs')).toBeUndefined()
  })

  // The read side is gated too, same discipline as the version floor's own
  // equivalent test: nothing in this codebase writes such a file, so this is
  // what stops one that arrived some other way from being honoured.
  it('grants already on disk for a non-persistable origin are NOT hydrated', () => {
    const storage = memoryLedgerStorage()
    storage.grants.set('http://127.0.0.1:8080', { fs: { patterns: [], grantedAt: 1 } })
    const ledger = new GrantLedger(storage)

    ledger.registerApp('http://127.0.0.1:8080', { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })

    expect(ledger.currentGrant('http://127.0.0.1:8080', 'fs')).toBeUndefined()
  })
})

// Same discipline as registerApp's and acknowledgeRollback's own
// persist-failure suites (grant-ledger.test.ts): the in-memory grant/revoke
// happens unconditionally and first, and a write failure is surfaced rather
// than swallowed -- silence here would let a revoked grant reappear on the
// very next restart with nothing reported.
describe('GrantLedger -- a grant/revoke persist failure still applies in-memory, and throws', () => {
  it('grant still applies in-memory even though the write threw', () => {
    const ledger = new GrantLedger(throwingGrantsLedgerStorage())
    ledger.registerApp(APP, { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })

    expect(() => { ledger.grant(APP, 'fs', [], 1) }).toThrow()

    expect(ledger.currentGrant(APP, 'fs')).toBeDefined()
  })

  it('grant throws the underlying error rather than swallowing it', () => {
    const ledger = new GrantLedger(throwingGrantsLedgerStorage())
    ledger.registerApp(APP, { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })

    expect(() => { ledger.grant(APP, 'fs', [], 1) })
      .toThrow(expect.objectContaining({ code: 'ENOSPC' }))
  })

  it('revoke still applies in-memory even though the write threw', () => {
    const ledger = new GrantLedger(throwingGrantsLedgerStorage())
    ledger.registerApp(APP, { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })
    expect(() => { ledger.grant(APP, 'fs', [], 1) }).toThrow() // grant() itself also throws (see above); the in-memory grant still landed
    const id = ledger.currentGrant(APP, 'fs')!.id

    expect(() => { ledger.revoke(APP, id) }).toThrow()

    expect(ledger.currentGrant(APP, 'fs')).toBeUndefined()
  })

  it('granting on a non-persistable origin never reaches the write, so it cannot throw at all', () => {
    const ledger = new GrantLedger(throwingLedgerStorage())
    ledger.registerApp('http://localhost:3000', { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })

    expect(() => { ledger.grant('http://localhost:3000', 'fs', [], 1) }).not.toThrow()
  })
})

// forgetOrigin (A60's escape hatch) is also the "remove this app" primitive's
// building block for the state this file owns -- ADR-0009's 2026-09-04
// amendment: unlike a plain revoke, forgetting an origin drops everything,
// including any persisted grants, so they do not reappear on the next
// restart.
describe('GrantLedger -- forgetOrigin also deletes persisted grants (A23/ADR-0009)', () => {
  it('deletes the persisted grants, so a fresh GrantLedger (simulating a restart) restores nothing', () => {
    const storage = memoryLedgerStorage()
    const before = new GrantLedger(storage)
    before.registerApp(APP, { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })
    before.grant(APP, 'fs', [], 1)

    before.forgetOrigin(APP)

    const after = new GrantLedger(storage) // the "restart"
    after.registerApp(APP, { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })
    expect(after.currentGrant(APP, 'fs')).toBeUndefined()
  })

  it('does not disturb a different origin\'s persisted grants', () => {
    const storage = memoryLedgerStorage()
    const ledger = new GrantLedger(storage)
    ledger.registerApp(APP, { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })
    ledger.grant(APP, 'fs', [], 1)
    ledger.registerApp('https://other.example', { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })
    ledger.grant('https://other.example', 'fs', [], 2)

    ledger.forgetOrigin(APP)

    expect(storage.grants.has(APP)).toBe(false)
    expect(storage.grants.has('https://other.example')).toBe(true)
  })

  it('does not throw when no LedgerStorage was ever supplied', () => {
    const ledger = new GrantLedger()
    ledger.registerApp(APP, { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })
    ledger.grant(APP, 'fs', [], 1)

    expect(() => { ledger.forgetOrigin(APP) }).not.toThrow()
  })

  it('leaves the in-memory grants intact when the on-disk grants delete fails', () => {
    const storage = memoryLedgerStorage()
    const failing: LedgerStorage = { ...storage, deleteGrants: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }) } }
    const ledger = new GrantLedger(failing)
    ledger.registerApp(APP, { ...manifestWith('1.0.0'), capabilities: { fs: { quotaBytes: 1 } } })
    ledger.grant(APP, 'fs', [], 1)

    expect(() => { ledger.forgetOrigin(APP) }).toThrow()

    expect(ledger.grantsFor(APP)).toHaveLength(1)
  })
})

// C-01/C-02/A137: the settings list must show and revoke an app that has not
// been opened this session -- WITHOUT any of it becoming live authority.
describe('the settings permissions list, for an app never opened this session', () => {
  function freshBroker (dir: string): ReturnType<typeof createBroker> {
    return createBroker({ ...baseDeps(), ledgerStorage: nodeLedgerStorage(dir) })
  }

  it('shows a persisted app by NAME across a restart, with its granted capability', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-perm-'))
    try {
      const manifest: Manifest = { ...manifestWith('1.0.0'), name: 'Example App', capabilities: { net: { tcp: { connect: ['a.example:443'] } } } }
      const first = freshBroker(dir)
      first.registerApp(APP, manifest)
      await first.grant(APP, 'tcp.connect', ['a.example:443'])

      // A genuinely separate broker over the same directory: the restart.
      const second = freshBroker(dir)
      const apps = second.app.persistedAppsSync()
      expect(apps.map((a) => a.origin)).toEqual([APP])
      expect(apps[0]?.appName).toBe('Example App')
      expect(Object.keys(apps[0]?.grants ?? {})).toEqual(['tcp.connect'])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('THE SAFETY PROPERTY: none of it is live authority until the app is opened', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-perm-'))
    try {
      const manifest: Manifest = { ...manifestWith('1.0.0'), capabilities: { net: { tcp: { connect: ['a.example:443'] } } } }
      const first = freshBroker(dir)
      first.registerApp(APP, manifest)
      await first.grant(APP, 'tcp.connect', ['a.example:443'])

      const second = freshBroker(dir)
      // Listed for display...
      expect(second.app.persistedAppsSync()).toHaveLength(1)
      // ...and yet the ledger holds NOTHING. This is the whole difference
      // between this and the withdrawn first attempt, which hydrated these
      // into live grants against a manifest also read off disk.
      expect(second.app.isRegisteredSync(APP)).toBe(false)
      expect(second.app.registeredOriginsSync()).toEqual([])
      await expect(second.app.grants(APP)).resolves.toEqual([])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('revokes by (origin, capability) for an app that is not loaded, and it stays revoked', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-perm-'))
    try {
      const manifest: Manifest = { ...manifestWith('1.0.0'), capabilities: { net: { tcp: { connect: ['a.example:443'] } } } }
      const first = freshBroker(dir)
      first.registerApp(APP, manifest)
      await first.grant(APP, 'tcp.connect', ['a.example:443'])

      const second = freshBroker(dir)
      await expect(second.revokePersisted(APP, 'tcp.connect')).resolves.toBe(true)
      expect(Object.keys(second.app.persistedAppsSync()[0]?.grants ?? {})).toEqual([])

      // And a third broker agrees -- it went to disk, not just to memory.
      expect(Object.keys(freshBroker(dir).app.persistedAppsSync()[0]?.grants ?? {})).toEqual([])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('revoking a capability that is not there is a no-op, reported as one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-perm-'))
    try {
      await expect(freshBroker(dir).revokePersisted(APP, 'tcp.connect')).resolves.toBe(false)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('keeps the app NAME when a revoke rewrites the file -- revoking one capability must not blank the list', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-perm-'))
    try {
      const manifest: Manifest = { ...manifestWith('1.0.0'), name: 'Keeps Its Name', capabilities: { net: { tcp: { connect: ['a.example:443'], listen: { network: ['*:8080'] } } } } }
      const first = freshBroker(dir)
      first.registerApp(APP, manifest)
      await first.grant(APP, 'tcp.connect', ['a.example:443'])
      await first.grant(APP, 'tcp.listen.network', ['*:8080'])

      const second = freshBroker(dir)
      await second.revokePersisted(APP, 'tcp.connect')
      const app = freshBroker(dir).app.persistedAppsSync()[0]
      expect(app?.appName).toBe('Keeps Its Name')
      expect(Object.keys(app?.grants ?? {})).toEqual(['tcp.listen.network'])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('an integration\'s principal, on the disk', () => {
  const PRINCIPAL = 'integration:https://app.example#node'
  const SIBLING = 'integration:https://app.example#btc'
  const fresh = (dir: string): ReturnType<typeof createBroker> => createBroker({ ...baseDeps(), ledgerStorage: nodeLedgerStorage(dir) })

  it('keeps its grants in a folder of its own, restores them at its own registration, and lists no app for it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-principal-'))
    try {
      const declared: Manifest = { ...manifestWith('1.0.0'), capabilities: { net: { tcp: { listen: { local: ['30000-30010'] } } } } }
      const first = fresh(dir)
      await first.registerApp(APP, declared)
      await first.registerApp(PRINCIPAL, declared)
      await first.grant(APP, 'tcp.listen.local', ['30000'])
      await first.grant(PRINCIPAL, 'tcp.listen.local', ['30001-30002'])

      expect(readdirSync(join(dir, 'grants')).sort()).toEqual([originHash(APP), originHash(PRINCIPAL)].sort())

      const second = fresh(dir)
      expect(second.app.persistedAppsSync().map((app) => app.origin)).toEqual([APP])
      expect(second.app.grantedPatternsSync(PRINCIPAL, 'tcp.listen.local')).toBeUndefined()
      await second.registerApp(PRINCIPAL, declared)
      expect(second.app.grantedPatternsSync(PRINCIPAL, 'tcp.listen.local')).toEqual(['30001-30002'])
      expect(second.app.grantedPatternsSync(SIBLING, 'tcp.listen.local')).toBeUndefined()
      expect(second.app.grantedPatternsSync(APP, 'tcp.listen.local')).toBeUndefined()

      await second.forgetOrigin(PRINCIPAL)
      expect(readdirSync(join(dir, 'grants')).filter((entry) => existsSync(join(dir, 'grants', entry, 'grants.json')))).toEqual([originHash(APP)])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('lists the integrations that hold a capability kind, stored or live, and never a site or an integration that holds none', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-principal-'))
    const SESSION = 'integration:http://127.0.0.1:8080#node'
    const declared: Manifest = { ...manifestWith('1.0.0'), capabilities: { net: { tcp: { listen: { local: ['30000-30010'] } } } } }
    const sorted = async (broker: ReturnType<typeof createBroker>): Promise<readonly string[]> => [...await broker.integrationPrincipalsWithKinds()].sort()
    try {
      const first = fresh(dir)
      for (const origin of [APP, PRINCIPAL, SIBLING, SESSION]) await first.registerApp(origin, declared)
      await first.grant(APP, 'tcp.listen.local', ['30000'])
      await first.grant(PRINCIPAL, 'tcp.listen.local', ['30001-30002'])
      await first.grant(SESSION, 'tcp.listen.local', ['30003'])
      // The one that was registered and granted nothing holds no kind: it is not named.
      expect(await sorted(first)).toEqual([PRINCIPAL, SESSION].sort())

      // After a restart only the stored one is, with no registration of its own: that is how a start finds what no row lists.
      const second = fresh(dir)
      expect(await sorted(second)).toEqual([PRINCIPAL])
      await second.registerApp(SIBLING, declared)
      await second.grant(SIBLING, 'tcp.listen.local', ['30004'])
      expect(await sorted(second)).toEqual([PRINCIPAL, SIBLING].sort())

      // A stored file whose last kind was revoked holds none, and a forgotten principal is named no more.
      await second.revokePersisted(PRINCIPAL, 'tcp.listen.local')
      expect(await sorted(second)).toEqual([SIBLING])
      await second.forgetOrigin(SIBLING)
      expect(await sorted(second)).toEqual([])
      expect(await sorted(fresh(dir))).toEqual([])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
