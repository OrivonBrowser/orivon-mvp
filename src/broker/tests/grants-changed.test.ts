import { describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import { APP, baseDeps, manifestWith, memoryLedgerStorage, stubFs } from './index.test-helpers.js'
import type { PickPathResult } from '../broker-contracts.js'

// `onGrantsChanged` (grant-events.ts) is the Settings Apps list's live-update
// source: every surface that grants or revokes goes through one of these
// four broker methods, so hooking them is the whole mechanism (start-
// internal-pages.ts's own header on this). Each test below is the same
// shape as this method's own existing behavioural suite (grant-widening.test.ts,
// user-selected.test.ts): call the real method through a real createBroker,
// and check the one new effect it now also has.

function pickedDirectory (path: string): () => Promise<PickPathResult> {
  return async () => ({ canceled: false, paths: [path] })
}

function pickedFiles (paths: readonly string[]): () => Promise<PickPathResult> {
  return async () => ({ canceled: false, paths })
}

describe('Broker.onGrantsChanged', () => {
  it('fires with the origin after grant()', async () => {
    const broker = createBroker(baseDeps())
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:*'] } } }))
    const seen: string[] = []
    broker.onGrantsChanged((origin) => { seen.push(origin) })

    await broker.grant(APP, 'tcp.connect', ['a.example:443'])

    expect(seen).toEqual([APP])
  })

  it('fires after revoke()', async () => {
    const broker = createBroker(baseDeps())
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:*'] } } }))
    const granted = await broker.grant(APP, 'tcp.connect', ['a.example:443'])
    const seen: string[] = []
    broker.onGrantsChanged((origin) => { seen.push(origin) })

    await broker.revoke(APP, granted.id)

    expect(seen).toEqual([APP])
  })

  it('fires after revokePersisted() actually removes something, never when there was nothing to remove', async () => {
    const broker = createBroker(baseDeps())
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:*'] } } }))
    await broker.grant(APP, 'tcp.connect', ['a.example:443'])
    const seen: string[] = []
    broker.onGrantsChanged((origin) => { seen.push(origin) })

    expect(await broker.revokePersisted(APP, 'tcp.connect')).toBe(true)
    expect(await broker.revokePersisted(APP, 'tcp.connect')).toBe(false)

    expect(seen).toEqual([APP])
  })

  it('fires after revokePersisted() of a live grant even when the revocation cannot be saved', async () => {
    const storage = memoryLedgerStorage()
    let full = false
    const writeGrants = storage.writeGrants.bind(storage)
    storage.writeGrants = (...args) => {
      if (full) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
      writeGrants(...args)
    }
    const broker = createBroker(baseDeps({ ledgerStorage: storage }))
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:*'] } } }))
    await broker.grant(APP, 'tcp.connect', ['a.example:443'])
    const seen: string[] = []
    broker.onGrantsChanged((origin) => { seen.push(origin) })
    full = true

    await expect(broker.revokePersisted(APP, 'tcp.connect')).rejects.toMatchObject({ code: 'internal' })

    expect(seen).toEqual([APP])
  })

  it('fires when a folder is picked (a fresh pick is as much a change as a grant)', async () => {
    const broker = createBroker(baseDeps({ pickPath: pickedDirectory('/home/user/Downloads') }))
    broker.registerApp(APP, manifestWith({}))
    const seen: string[] = []
    broker.onGrantsChanged((origin) => { seen.push(origin) })

    await broker.fs.userSelected(APP, { directory: true })

    expect(seen).toEqual([APP])
  })

  it('fires once per file when several are picked at once', async () => {
    const broker = createBroker(baseDeps({
      fs: stubFs({ files: new Map([['/home/user/a.txt', new Uint8Array([1])], ['/home/user/b.txt', new Uint8Array([2])]]) }),
      pickPath: pickedFiles(['/home/user/a.txt', '/home/user/b.txt'])
    }))
    broker.registerApp(APP, manifestWith({}))
    const seen: string[] = []
    broker.onGrantsChanged((origin) => { seen.push(origin) })

    await broker.fs.userSelected(APP, { multiple: true })

    expect(seen).toEqual([APP, APP])
  })

  it('never fires when the picker is cancelled', async () => {
    const broker = createBroker(baseDeps({ pickPath: async () => ({ canceled: true }) }))
    broker.registerApp(APP, manifestWith({}))
    let calls = 0
    broker.onGrantsChanged(() => { calls += 1 })

    await broker.fs.userSelected(APP, { directory: true })

    expect(calls).toBe(0)
  })

  it('fires after revokeUserSelectedPath() removes a pick', async () => {
    const broker = createBroker(baseDeps({ pickPath: pickedDirectory('/home/user/Downloads') }))
    broker.registerApp(APP, manifestWith({}))
    await broker.fs.userSelected(APP, { directory: true })
    const [pick] = await broker.app.pickedPaths(APP)
    const seen: string[] = []
    broker.onGrantsChanged((origin) => { seen.push(origin) })

    await broker.revokeUserSelectedPath(APP, pick!.id)

    expect(seen).toEqual([APP])
  })

  it('closes what a pick opened and says so even when the revocation cannot be saved, then throws', async () => {
    const storage = memoryLedgerStorage()
    let full = false
    const writePickedPaths = storage.writePickedPaths.bind(storage)
    storage.writePickedPaths = (...args) => {
      if (full) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
      writePickedPaths(...args)
    }
    const broker = createBroker(baseDeps({ ledgerStorage: storage, pickPath: pickedFiles(['/home/user/a.txt']), fs: stubFs({ files: new Map([['/home/user/a.txt', new Uint8Array([1])]]) }) }))
    broker.registerApp(APP, manifestWith({}))
    const handles = await broker.fs.userSelected(APP, {})
    const handle = (handles as ReadonlyArray<{ stat: () => Promise<unknown> }>)[0]!
    const [pick] = await broker.app.pickedPaths(APP)
    const seen: string[] = []
    broker.onGrantsChanged((origin) => { seen.push(origin) })
    full = true

    await expect(broker.revokeUserSelectedPath(APP, pick!.id)).rejects.toMatchObject({ code: 'internal' })

    await expect(handle.stat()).rejects.toThrow()
    expect(seen).toEqual([APP])
  })

  it('stops firing once the listener unsubscribes', async () => {
    const broker = createBroker(baseDeps())
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:*'] } } }))
    let calls = 0
    const off = broker.onGrantsChanged(() => { calls += 1 })
    off()

    await broker.grant(APP, 'tcp.connect', ['a.example:443'])

    expect(calls).toBe(0)
  })
})

describe('a removal the disk refuses to write', () => {
  const full = (): never => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }) }

  it('still closes what a taken-back pick held open, tells listeners, then says it failed', async () => {
    const storage = memoryLedgerStorage()
    const broker = createBroker(baseDeps({ pickPath: pickedDirectory('/home/user/Downloads'), ledgerStorage: storage }))
    broker.registerApp(APP, manifestWith({}))
    const handle = await broker.fs.userSelected(APP, { directory: true }) as { readdir: (path: string) => Promise<unknown> }
    const [pick] = await broker.app.pickedPaths(APP)
    const seen: string[] = []
    broker.onGrantsChanged((origin) => { seen.push(origin) })
    storage.writePickedPaths = full

    await expect(broker.revokeUserSelectedPath(APP, pick!.id)).rejects.toMatchObject({ code: 'internal' })

    await expect(handle.readdir('.')).rejects.toMatchObject({ code: 'revoked' })
    expect(seen).toEqual([APP])
    expect(await broker.app.pickedPaths(APP)).toEqual([])
  })

  it('tells listeners of a capability already gone from memory', async () => {
    const storage = memoryLedgerStorage()
    const broker = createBroker(baseDeps({ ledgerStorage: storage }))
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:*'] } } }))
    await broker.grant(APP, 'tcp.connect', ['a.example:443'])
    const seen: string[] = []
    broker.onGrantsChanged((origin) => { seen.push(origin) })
    storage.writeGrants = full

    await expect(broker.revokePersisted(APP, 'tcp.connect')).rejects.toMatchObject({ code: 'internal' })

    expect(seen).toEqual([APP])
  })
})
