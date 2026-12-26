import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import type { Broker } from '../broker-contracts.js'
import { createFolderWatcher } from '../adapters/folder-watcher.js'
import { nodeFs } from '../adapters/node-fs-adapter.js'
import { closeWatch, createWatchTransport, openWatch, readWatch } from '../transport/dispatch/fs-watch.js'
import type { FsWatchNextParams } from '../transport/fs-dir-validation.js'
import type { ControlEvent, ControlSender } from '../transport/relay/port-transport.js'
import type { FailableDirectoryHandle } from '../handles/handle-contracts.js'
import type { FolderWatcher } from '../fs-contracts.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'

// `DirectoryHandle.watch` through a real createBroker: every way a watch ends closes the system's watches.

let base: string
let folder: string
let live = 0
const counting = (): FolderWatcher => {
  const real = createFolderWatcher()
  return {
    supply: real.supply,
    watch: async (request) => await real.watch({ ...request, budget: { take: () => request.budget.take() && (live++, true), give: () => { live--; request.budget.give() } } })
  }
}

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'orivon-watch-broker-')))
  folder = join(base, 'picked')
  mkdirSync(join(folder, 'sub'), { recursive: true })
  live = 0
})
afterEach(() => { rmSync(base, { recursive: true, force: true }) })

async function picked (): Promise<{ broker: Broker, dir: FailableDirectoryHandle }> {
  const broker = createBroker(baseDeps({
    fs: { ...nodeFs(join(base, 'data')), watcher: counting() },
    // As the browser wires it: a folder in the computer's own temporary one may be picked, wherever that is (`/dev/shm` too).
    privateSessionGuard: () => ({ tempDir: tmpdir(), isPrivateDirName: () => false }),
    pickPath: async () => ({ canceled: false, paths: [folder] })
  }))
  broker.registerApp(APP, manifestWith({}))
  const dir = await broker.fs.userSelected(APP, { directory: true })
  return { broker, dir: dir as FailableDirectoryHandle }
}

/** A WebContents as far as the watch cares about one: its end events. */
function page (): { event: ControlEvent, emit: (name: string, ...args: unknown[]) => void } {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
  const sender = {
    mainFrame: null,
    session: undefined,
    reload: () => {},
    isDestroyed: () => false,
    getURL: () => 'https://gone.example/',
    on: ((name: string, listener: (...args: unknown[]) => void) => { listeners.set(name, [...listeners.get(name) ?? [], listener]) }) as NonNullable<ControlSender['on']>
  }
  return { event: { sender, senderFrame: null }, emit: (name, ...args) => { for (const listener of listeners.get(name) ?? []) listener(...args) } }
}

describe('a watch ends with what it belongs to', () => {
  it('confines the folder to the picked one, and refuses what is no folder', async () => {
    const { dir } = await picked()
    writeFileSync(join(folder, 'file'), '1')
    await expect(dir.watch({ path: '..' })).rejects.toMatchObject({ code: 'denied' })
    await expect(dir.watch({ path: 'file' })).rejects.toMatchObject({ code: 'notFound' })
    await expect(dir.watch({ path: 'missing' })).rejects.toMatchObject({ code: 'notFound' })
    expect(live).toBe(0)
  })

  it('the folder handle closing ends every watch cleanly', async () => {
    const { dir } = await picked()
    const one = await dir.watch()
    const two = await dir.watch({ path: 'sub', recursive: true })
    expect(live).toBe(2)
    await dir.close()
    expect(live).toBe(0)
    await expect(one.ended()).resolves.toEqual({ changes: [], done: true })
    await expect(two.next()).resolves.toEqual({ changes: [], done: true })
    await expect(dir.watch()).rejects.toMatchObject({ code: 'closed' })
    expect(live).toBe(0)
  })

  it('the person taking the folder back ends it as revoked', async () => {
    const { broker, dir } = await picked()
    const watch = await dir.watch()
    const waiting = watch.next()
    const [pick] = await broker.app.pickedPaths(APP)
    await broker.revokeUserSelectedPath(APP, pick!.id)
    expect(live).toBe(0)
    await expect(waiting).resolves.toEqual({ changes: [], done: true, code: 'revoked' })
  })

  it('the session ending closes it', async () => {
    const { broker, dir } = await picked()
    await dir.watch({ recursive: true })
    await broker.dropOrigin(APP)
    expect(live).toBe(0)
  })

  it.each(['did-navigate', 'render-process-gone', 'destroyed'])('the page going (%s) closes it and forgets it', async (ends) => {
    const { dir } = await picked()
    const { event, emit } = page()
    const transport = createWatchTransport()
    const made = await openWatch(transport, APP, dir, { id: dir.id }, event, undefined)
    expect(live).toBe(1)
    emit(ends)
    expect(live).toBe(0)
    expect(transport.registry.get(APP, made!.id)).toBeUndefined()
  })

  it('a load that fails and puts an error page in the place of the page closes it too', async () => {
    const { dir } = await picked()
    const { event, emit } = page()
    const transport = createWatchTransport()
    await openWatch(transport, APP, dir, { id: dir.id }, event, undefined)
    emit('did-fail-provisional-load', {}, -105, '', 'https://elsewhere.example/', true)
    expect(live).toBe(1)
    emit('did-fail-provisional-load', {}, -105, '', 'https://gone.example/', true)
    expect(live).toBe(0)
  })

  it('another origin can neither read nor close it, and the app closing it frees it', async () => {
    const { dir } = await picked()
    const transport = createWatchTransport()
    const made = await openWatch(transport, APP, dir, { id: dir.id }, page().event, undefined)
    const read: FsWatchNextParams = { id: made!.id }
    await expect(readWatch(transport, 'https://other.example', read)).resolves.toEqual({ changes: [], done: true })
    closeWatch(transport, 'https://other.example', made!.id)
    expect(live).toBe(1)
    closeWatch(transport, APP, made!.id)
    expect(live).toBe(0)
  })

  it('a page that left while the watch was being made gets none', async () => {
    const { dir } = await picked()
    const { event, emit } = page()
    const opening = openWatch(createWatchTransport(), APP, dir, { id: dir.id, recursive: true }, event, undefined)
    emit('did-navigate')
    await expect(opening).resolves.toBeUndefined()
    expect(live).toBe(0)
  })
})
