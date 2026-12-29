import { describe, expect, it } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, memoryLedgerStorage, stubFs } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import type { Broker } from '../broker-contracts.js'

// fs.quotaBytes measures what the app's files occupy, not how many bytes it
// has ever written: rewriting a file charges only its growth, removing or
// replacing one gives its bytes back, and the count starts from what is
// already on disk rather than from zero every session.

const ROOT = '/apps/app'

async function quotaBroker (quotaBytes: number, files = new Map<string, Uint8Array>()): Promise<Broker> {
  const broker = createBroker(baseDeps({ fs: stubFs({ files }) }))
  await broker.registerApp(APP, manifestWith({ fs: { quotaBytes } }))
  await broker.grant(APP, 'fs', [])
  return broker
}

const bytes = (n: number): Uint8Array => new Uint8Array(n)

describe('fs.quotaBytes counts disk usage', () => {
  it('rewriting a file charges only its growth -- a database rewritten on every load never runs out', async () => {
    const broker = await quotaBroker(100)

    for (let i = 0; i < 10; i += 1) await broker.fs.writeFile(APP, 'data.db', bytes(80))
    await broker.fs.writeFile(APP, 'data.db', bytes(90))

    expect((await rejection(broker.fs.writeFile(APP, 'other.db', bytes(20)))).code).toBe('limit')
  })

  it('rewriting a file smaller gives the difference back', async () => {
    const broker = await quotaBroker(100)
    await broker.fs.writeFile(APP, 'a', bytes(90))

    await broker.fs.writeFile(APP, 'a', bytes(10))

    await expect(broker.fs.writeFile(APP, 'b', bytes(80))).resolves.toBeUndefined()
  })

  it('removing a file gives its bytes back', async () => {
    const broker = await quotaBroker(100)
    await broker.fs.writeFile(APP, 'a', bytes(90))

    await broker.fs.rm(APP, 'a')

    await expect(broker.fs.writeFile(APP, 'b', bytes(90))).resolves.toBeUndefined()
  })

  it('removing a directory gives back everything under it', async () => {
    const broker = await quotaBroker(100)
    await broker.fs.mkdir(APP, 'cache', { recursive: true })
    await broker.fs.writeFile(APP, 'cache/one', bytes(45))
    await broker.fs.writeFile(APP, 'cache/two', bytes(45))

    await broker.fs.rm(APP, 'cache', { recursive: true })

    await expect(broker.fs.writeFile(APP, 'b', bytes(90))).resolves.toBeUndefined()
  })

  it('renaming over a file gives the replaced file\'s bytes back -- the write-then-rename save', async () => {
    const broker = await quotaBroker(100)
    await broker.fs.writeFile(APP, 'data.db', bytes(60))
    await broker.fs.writeFile(APP, 'data.db~', bytes(30))

    await broker.fs.rename(APP, 'data.db~', 'data.db')

    await expect(broker.fs.writeFile(APP, 'more', bytes(70))).resolves.toBeUndefined()
  })

  it('renaming a file onto itself gives nothing back', async () => {
    const broker = await quotaBroker(100)
    await broker.fs.writeFile(APP, 'a', bytes(90))

    await broker.fs.rename(APP, 'a', 'a')

    expect((await rejection(broker.fs.writeFile(APP, 'b', bytes(20)))).code).toBe('limit')
  })

  it('starts from what is already on disk, not from zero', async () => {
    const broker = await quotaBroker(100, new Map([[`${ROOT}/old.db`, bytes(90)]]))

    expect((await rejection(broker.fs.writeFile(APP, 'new.db', bytes(20)))).code).toBe('limit')
    await expect(broker.fs.writeFile(APP, 'new.db', bytes(10))).resolves.toBeUndefined()
  })
})

describe('a folder that cannot be measured', () => {
  async function unmeasurable (quota: number | undefined): Promise<{ broker: Broker, heal: () => void }> {
    let broken = true
    const stub = stubFs({ files: new Map() })
    const measure = stub.diskUsage
    const broker = createBroker(baseDeps({
      fs: { ...stub, diskUsage: async (path) => { if (broken) throw Object.assign(new Error('too long'), { code: 'ENAMETOOLONG' }); return await measure?.(path) ?? 0 } }
    }))
    await broker.registerApp(APP, manifestWith({ fs: quota === undefined ? {} : { quotaBytes: quota } }))
    await broker.grant(APP, 'fs', [])
    return { broker, heal: () => { broken = false } }
  }

  it('refuses growth under a quota, keeps reads and removals, and counts again once it can be measured', async () => {
    const { broker, heal } = await unmeasurable(100)

    expect((await rejection(broker.fs.writeFile(APP, 'a', bytes(10)))).code).toBe('limit')
    await broker.fs.mkdir(APP, 'dir')
    await expect(broker.fs.rm(APP, 'dir', { recursive: true })).resolves.toBeUndefined()

    heal()
    await expect(broker.fs.writeFile(APP, 'a', bytes(10))).resolves.toBeUndefined()
  })

  it('leaves an app with no quota writing', async () => {
    const { broker } = await unmeasurable(undefined)

    await expect(broker.fs.writeFile(APP, 'a', bytes(10))).resolves.toBeUndefined()
  })
})

describe('a restored app, not registered again yet', () => {
  it('is held to the quota its pinned manifest declares', async () => {
    const storage = memoryLedgerStorage()
    storage.writeGrants(APP, { fs: { patterns: [], grantedAt: 1 } })
    const broker = createBroker(baseDeps({ fs: stubFs({}), ledgerStorage: storage }))
    await broker.app.hydrateFromPinnedManifest(APP, manifestWith({ fs: { quotaBytes: 100 } }))

    expect((await rejection(broker.fs.writeFile(APP, 'big', bytes(1000)))).code).toBe('limit')
    await broker.fs.writeFile(APP, 'small', bytes(100))
  })
})

describe('a later manifest that drops fs', () => {
  it('keeps the declared size on the grant that stays, also when fs comes back without one', async () => {
    const broker = await quotaBroker(100)

    await broker.registerApp(APP, manifestWith({}))
    expect((await rejection(broker.fs.writeFile(APP, 'a', bytes(200)))).code).toBe('limit')
    await broker.registerApp(APP, manifestWith({ fs: {} }))
    expect((await rejection(broker.fs.writeFile(APP, 'a', bytes(200)))).code).toBe('limit')
    await expect(broker.fs.writeFile(APP, 'a', bytes(90))).resolves.toBeUndefined()

    await broker.grant(APP, 'fs', [])
    await expect(broker.fs.writeFile(APP, 'a', bytes(200))).resolves.toBeUndefined()
  })

  it('bounds nothing that was never bounded, and follows a manifest that still declares fs', async () => {
    const broker = createBroker(baseDeps({ fs: stubFs({ files: new Map() }) }))
    await broker.registerApp(APP, manifestWith({ fs: {} }))
    await broker.grant(APP, 'fs', [])
    await broker.registerApp(APP, manifestWith({}))
    await expect(broker.fs.writeFile(APP, 'a', bytes(200))).resolves.toBeUndefined()

    const raised = await quotaBroker(100)
    await raised.registerApp(APP, manifestWith({ fs: { quotaBytes: 300 } }))
    await expect(raised.fs.writeFile(APP, 'a', bytes(200))).resolves.toBeUndefined()
  })
})
