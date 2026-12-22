// The installed apps served again at a start, several at a time: how many at once, what each origin's failure does to the rest,
// that each pin is read once, and the prune of superseded files that follows the start.

import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { bundleTree } from '../../../broker/policy/bundle-hash.js'
import { partitionFor } from '../../../broker/grants/origin-hash.js'
import { fromBundleTree } from '../../../broker/policy/pin.js'
import { nodeLoaderStorage } from '../../cache/node-storage.js'
import { appRootDirectoryName } from '../../cache/storage.js'
import type { AppRequestHandler } from '../../serve/serve.js'
import { manifestJson, utf8 } from '../../tests/test-helpers.js'

type Storage = ReturnType<typeof nodeLoaderStorage>
type FakeSession = Session & { handlers: Map<string, AppRequestHandler> }

function fakeSession (): FakeSession {
  const handlers = new Map<string, AppRequestHandler>()
  return {
    protocol: {
      isProtocolHandled: (scheme: string) => handlers.has(scheme),
      unhandle: (scheme: string) => { handlers.delete(scheme) },
      handle: (scheme: string, handler: AppRequestHandler) => { handlers.set(scheme, handler) }
    },
    handlers
  } as unknown as FakeSession
}

async function pinApp (storage: Storage, origin: string, files: Record<string, string> = { '/index.html': 'v1' }): Promise<void> {
  const entries = [
    { path: '/.well-known/orivon.json', content: utf8(manifestJson()) },
    ...Object.entries(files).map(([path, text]) => ({ path, content: utf8(text) }))
  ]
  const tree = await bundleTree(entries)
  for (const entry of entries) await storage.writeAsset(origin, entry.path, entry.content)
  await storage.writePin(origin, fromBundleTree(origin, tree.root, tree.assets, '1.0.0', 0))
}

const originOf = (index: number): string => `https://restore-${String(index)}.example`

/** `count` pinned apps in a fresh profile, named by `originOf`. */
async function profileWith (count: number): Promise<Storage> {
  const storage = nodeLoaderStorage(await mkdtemp(join(tmpdir(), 'orivon-restore-')))
  for (let index = 0; index < count; index++) await pinApp(storage, originOf(index))
  return storage
}

/** A start of the process: the loader's modules loaded afresh over sessions of their own, as a restart has. */
async function start (): Promise<{ serve: typeof import('../serve.js'), restore: typeof import('../restore.js'), sessions: Map<string, FakeSession> }> {
  vi.resetModules()
  const sessions = new Map<string, FakeSession>()
  vi.doMock('electron', () => ({
    session: {
      fromPartition: (partition: string) => {
        const made = sessions.get(partition) ?? fakeSession()
        sessions.set(partition, made)
        return made
      }
    }
  }))
  return { serve: await import('../serve.js'), restore: await import('../restore.js'), sessions }
}

/** Holds each origin in its session's preparation until the test lets it go, and counts how many are held at once. */
function holdPreparation (serve: typeof import('../serve.js'), options: { readonly refuse?: string } = {}): { readonly entered: () => string[], readonly peak: () => number, readonly release: () => void } {
  const entered: string[] = []
  const releases: Array<() => void> = []
  let inside = 0
  let peak = 0
  serve.beforeAppSessionServes(async (_session, origin) => {
    entered.push(origin)
    inside += 1
    peak = Math.max(peak, inside)
    await new Promise<void>((resolve) => { releases.push(resolve) })
    inside -= 1
    if (origin === options.refuse) throw new Error('could not prepare')
  })
  return { entered: () => [...entered], peak: () => peak, release: () => { releases.splice(0).forEach((resolve) => { resolve() }) } }
}

/** Lets every origin that can run reach its preparation, then every one held go on, until the restore has ended. */
async function releaseUntil (done: Promise<unknown>, hold: { readonly release: () => void }): Promise<void> {
  let ended = false
  void done.finally(() => { ended = true }).catch(() => {})
  while (!ended) {
    hold.release()
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

afterEach(() => {
  vi.doUnmock('electron')
  vi.restoreAllMocks()
})

describe('restorePinnedServing: several apps at a time', () => {
  it('serves never more than `width` at once, all of them in the end, and says how many and how fast', async () => {
    const storage = await profileWith(7)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { serve, restore } = await start()
    const hold = holdPreparation(serve)

    const done = restore.restorePinnedServing(storage, undefined, undefined, { width: 3 })
    await vi.waitFor(() => { expect(hold.entered()).toHaveLength(3) })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(hold.entered()).toHaveLength(3)
    await releaseUntil(done, hold)

    expect((await done).every((result) => result.ok)).toBe(true)
    expect(hold.entered()).toHaveLength(7)
    expect(hold.peak()).toBe(3)
    expect(log.mock.calls.map((call) => String(call[0]))).toEqual([expect.stringMatching(/^\[loader\] 7 installed apps served again in \d+ ms, at most 3 at a time$/)])
  })

  it('stays narrow until the signal comes, then goes to the wider width', async () => {
    const storage = await profileWith(9)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { serve, restore } = await start()
    const hold = holdPreparation(serve)
    let widen = (): void => {}
    const widenWhen = new Promise<void>((resolve) => { widen = resolve })

    const done = restore.restorePinnedServing(storage, undefined, undefined, { width: 2, widerTo: 5, widenWhen })
    await vi.waitFor(() => { expect(hold.entered()).toHaveLength(2) })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(hold.entered()).toHaveLength(2)
    widen()
    await vi.waitFor(() => { expect(hold.entered()).toHaveLength(5) })
    await releaseUntil(done, hold)

    expect(await done).toHaveLength(9)
    expect(hold.peak()).toBe(5)
  })

  it('finishes at the narrow width when the signal never comes', async () => {
    const storage = await profileWith(5)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { serve, restore } = await start()
    const hold = holdPreparation(serve)

    const done = restore.restorePinnedServing(storage, undefined, undefined, { width: 2, widerTo: 4, widenWhen: new Promise(() => {}) })
    await releaseUntil(done, hold)

    expect(await done).toHaveLength(5)
    expect(hold.peak()).toBe(2)
  })

  it('serves one at a time when no width is given, as it always did', async () => {
    const storage = await profileWith(3)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { serve, restore } = await start()
    const hold = holdPreparation(serve)

    const done = restore.restorePinnedServing(storage)
    await releaseUntil(done, hold)

    expect(await done).toHaveLength(3)
    expect(hold.peak()).toBe(1)
  })

  it('goes on past an origin that fails, and reports each in the order of the list whichever finished first', async () => {
    const storage = await profileWith(5)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { serve, restore } = await start()
    const hold = holdPreparation(serve, { refuse: originOf(1) })
    const listed = await storage.listPinnedOrigins()

    const done = restore.restorePinnedServing(storage, undefined, undefined, { width: 3 })
    await releaseUntil(done, hold)
    const results = await done

    expect(results.map((result) => result.origin)).toEqual(listed)
    expect(results.filter((result) => !result.ok).map((result) => result.origin)).toEqual([originOf(1)])
    expect(results.filter((result) => result.ok)).toHaveLength(4)
    expect(error.mock.calls.filter((call) => String(call[0]).includes('failed to restore'))).toHaveLength(1)
    for (const result of results) expect(serve.isOriginServedFromCacheSync(result.origin)).toBe(true)
  })
})

describe('restorePinnedServing: each pin is read once', () => {
  it('reads no pin again after the list: the origins it serves and the ones it verifies in full alike', async () => {
    const storage = await profileWith(3)
    await storage.writeFullCheckMark(originOf(2), true)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const readPin = vi.spyOn(storage, 'readPin')
    const listPinned = vi.spyOn(storage, 'listPinned')
    const { restore, serve } = await start()

    const results = await restore.restorePinnedServing(storage, undefined, undefined, { width: 2 })

    expect(results.every((result) => result.ok)).toBe(true)
    expect(listPinned).toHaveBeenCalledTimes(1)
    expect(readPin).not.toHaveBeenCalled()
    expect(serve.isOriginServedFromCacheSync(originOf(2))).toBe(true)
  })
})

describe('restorePinnedServing: an install that lands while the restore is serving the origin', () => {
  it('is not replaced by the older pin of the list', async () => {
    const storage = await profileWith(1)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { serve, restore, sessions } = await start()
    let release = (): void => {}
    let preparations = 0
    serve.beforeAppSessionServes(async () => {
      preparations += 1
      if (preparations === 1) await new Promise<void>((resolve) => { release = resolve })
    })

    const done = restore.restorePinnedServing(storage)
    await vi.waitFor(() => { expect(preparations).toBe(1) })
    await serve.registerServingFor(storage, originOf(0))
    const installed = sessions.get(partitionFor(originOf(0)))?.handlers.get('https')
    release()
    await done

    expect(installed).toBeDefined()
    expect(sessions.get(partitionFor(originOf(0)))?.handlers.get('https')).toBe(installed)
  })
})

describe('restorePinnedServing: an origin an install served after the pins were listed', () => {
  it('is left as the install made it, since the pin the list holds for it may be the older one; an install before the list changes nothing', async () => {
    const storage = await profileWith(3)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { serve, restore, sessions } = await start()
    await serve.registerServingFor(storage, originOf(2))
    const listPinned = storage.listPinned.bind(storage)
    let installedMeanwhile: unknown
    vi.spyOn(storage, 'listPinned').mockImplementationOnce(async () => {
      const pins = await listPinned()
      await serve.registerServingFor(storage, originOf(0))
      installedMeanwhile = sessions.get(partitionFor(originOf(0)))?.handlers.get('https')
      return pins
    })
    const beforeTheList = sessions.get(partitionFor(originOf(2)))?.handlers.get('https')

    const results = await restore.restorePinnedServing(storage, undefined, undefined, { width: 2 })

    expect(installedMeanwhile).toBeDefined()
    expect(results).toEqual((await storage.listPinnedOrigins()).map((origin) => ({ origin, ok: true })))
    expect(sessions.get(partitionFor(originOf(0)))?.handlers.get('https')).toBe(installedMeanwhile)
    expect(sessions.get(partitionFor(originOf(1)))?.handlers.get('https')).toBeDefined()
    expect(sessions.get(partitionFor(originOf(2)))?.handlers.get('https')).not.toBe(beforeTheList)
  })
})

describe('restorePinnedServing: an origin that does not finish', () => {
  it('serves every other origin, and names the one still in flight', async () => {
    const storage = await profileWith(5)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { serve, restore } = await start()
    const [stuck, ...others] = await storage.listPinnedOrigins()
    serve.beforeAppSessionServes(async (_session, origin) => { if (origin === stuck) await new Promise<void>(() => {}) })

    void restore.restorePinnedServing(storage, undefined, undefined, { width: 2 }, 300)

    await vi.waitFor(() => { for (const origin of others) expect(serve.isOriginPinnedSync(origin)).toBe(true) }, { timeout: 3000 })
    await vi.waitFor(() => { expect(warn.mock.calls.map((call) => String(call[0]))).toContain(`[loader] still serving again after 0 s: ${String(stuck)}`) }, { timeout: 3000 })
    expect(serve.isOriginServedFromCacheSync(String(stuck))).toBe(false)
  })

  it('counts as served again only the apps that are served: a damaged bundle is not one', async () => {
    const storage = await profileWith(3)
    await storage.writeAsset(originOf(1), '/.well-known/orivon.json', utf8('damaged'))
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { restore } = await start()

    await restore.restorePinnedServing(storage)

    expect(log.mock.calls.map((call) => String(call[0]))).toEqual([expect.stringMatching(/^\[loader\] 2 installed apps served again/)])
  })
})

describe('pruneRestoredApps: after the start', () => {
  const FILES_V2 = { '/index.html': 'v2' }

  /** A profile whose one app is pinned as v2 with a file only v1 had still on disk, and a start that served it. */
  async function restoredWithLeftovers (origin: string): Promise<{ storage: Storage, userData: string, serve: typeof import('../serve.js'), restore: typeof import('../restore.js') }> {
    const userData = await mkdtemp(join(tmpdir(), 'orivon-prune-after-'))
    const storage = nodeLoaderStorage(userData)
    await pinApp(storage, origin, FILES_V2)
    await storage.writeAsset(origin, '/chunk-old.js', utf8('left by v1'))
    const { serve, restore } = await start()
    await restore.restorePinnedServing(storage)
    return { storage, userData, serve, restore }
  }

  /** A queue that records what ran inside it. */
  function recordingQueue (): { readonly inQueue: Parameters<typeof import('../restore.js').pruneRestoredApps>[0], readonly log: string[] } {
    const log: string[] = []
    return {
      log,
      inQueue: async (origin, task) => {
        log.push(`enter ${origin}`)
        try {
          return await task()
        } finally {
          log.push(`leave ${origin}`)
        }
      }
    }
  }

  it('leaves the superseded files where they are until it runs, and then removes them, each app under its own queue', async () => {
    const origin = 'https://prune-after.example'
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { storage, restore } = await restoredWithLeftovers(origin)
    expect(await storage.readAsset(origin, '/chunk-old.js')).toBeDefined()
    const prune = vi.spyOn(storage, 'pruneAssets')
    const prunedInside: Array<readonly [string, number]> = []

    await restore.pruneRestoredApps(async (queued, task) => {
      const before = prune.mock.calls.length
      const outcome = await task()
      prunedInside.push([queued, prune.mock.calls.length - before])
      return outcome
    })

    expect(prunedInside).toEqual([[origin, 1]])
    expect(await storage.readAsset(origin, '/chunk-old.js')).toBeUndefined()
    expect(await storage.readAsset(origin, '/index.html')).toBeDefined()
    expect(log.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('superseded'))).toEqual([expect.stringMatching(/^\[loader\] 1 superseded files removed, 1 installed apps checked, in \d+ ms$/)])
  })

  it('says nothing when it removed no file', async () => {
    const storage = await profileWith(2)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { restore } = await start()
    await restore.restorePinnedServing(storage)

    await restore.pruneRestoredApps(recordingQueue().inQueue)

    expect(log.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('superseded'))).toEqual([])
  })

  it('keeps a file a running install wrote before its pin landed: the pin is read inside the queue', async () => {
    const origin = 'https://prune-mid-install.example'
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { storage, restore } = await restoredWithLeftovers(origin)
    const { withOriginQueue } = await import('../../../main/install/origin-queue.js')
    let land = (): void => {}
    let written = (): void => {}
    const held = new Promise<void>((resolve) => { land = resolve })
    const wrote = new Promise<void>((resolve) => { written = resolve })
    const install = withOriginQueue(origin, async () => {
      await storage.writeAsset(origin, '/chunk-new.js', utf8('new chunk'))
      written()
      await held
      await pinApp(storage, origin, { '/index.html': 'v3', '/chunk-new.js': 'new chunk' })
    })
    await wrote

    const pruned = restore.pruneRestoredApps(withOriginQueue)
    await new Promise((resolve) => setTimeout(resolve, 50))
    land()
    await Promise.all([install, pruned])

    expect(await storage.readAsset(origin, '/chunk-new.js')).toBeDefined()
  })

  it('does not let one held queue delay the others, ends after its wait, and finishes that app when the queue is free', async () => {
    const held = 'https://prune-held.example'
    const free = 'https://prune-free.example'
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { storage, restore } = await restoredWithLeftovers(held)
    await pinApp(storage, free, FILES_V2)
    await storage.writeAsset(free, '/chunk-old.js', utf8('left by v1'))
    await restore.restorePinnedServing(storage)
    const { withOriginQueue } = await import('../../../main/install/origin-queue.js')
    let release = (): void => {}
    const question = withOriginQueue(held, async () => { await new Promise<void>((resolve) => { release = resolve }) })

    await restore.pruneRestoredApps(withOriginQueue, 200)

    expect(await storage.readAsset(free, '/chunk-old.js')).toBeUndefined()
    expect(await storage.readAsset(held, '/chunk-old.js')).toBeDefined()
    expect(warn.mock.calls.map((call) => String(call[0]))).toContain(`[loader] superseded files not yet removed after 0 s: ${held}; each is done when its queue is free`)
    release()
    await question
    await vi.waitFor(() => { expect(log.mock.calls.map((call) => String(call[0])).some((line) => line.startsWith('[loader] 2 superseded files removed, 2 installed apps checked'))).toBe(true) })
    expect(await storage.readAsset(held, '/chunk-old.js')).toBeUndefined()
  })

  it('clears the staging a crashed run left', async () => {
    const origin = 'https://prune-staging.example'
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { userData, restore } = await restoredWithLeftovers(origin)
    const leftover = join(userData, 'apps', appRootDirectoryName(origin), 'staging', randomUUID())
    await mkdir(leftover, { recursive: true })
    await writeFile(join(leftover, randomUUID()), 'left by a run that crashed')

    await restore.pruneRestoredApps(recordingQueue().inQueue)

    await expect(readdir(join(userData, 'apps', appRootDirectoryName(origin), 'staging'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('leaves an app whose pin moved since it was served for the next start, and says so', async () => {
    const origin = 'https://prune-moved.example'
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { storage, restore } = await restoredWithLeftovers(origin)
    await pinApp(storage, origin, { '/index.html': 'v3', '/chunk-new.js': 'new chunk' })

    await restore.pruneRestoredApps(recordingQueue().inQueue)

    expect(await storage.readAsset(origin, '/chunk-old.js')).toBeDefined()
    expect(log.mock.calls.map((call) => String(call[0]))).toContain('[loader] superseded files of 1 apps left for the next start: their pin moved since they were served')
  })

  it('leaves an app this run still serves a superseded file of, though its pin is the one it was served as again', async () => {
    const origin = 'https://prune-rolled-back.example'
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { storage, serve, restore } = await restoredWithLeftovers(origin)
    await pinApp(storage, origin, { '/index.html': 'v3', '/chunk-new.js': 'new chunk' })
    await serve.registerServingFor(storage, origin)
    await pinApp(storage, origin, FILES_V2)

    await restore.pruneRestoredApps(recordingQueue().inQueue)

    expect(await storage.readAsset(origin, '/chunk-old.js')).toBeDefined()
    expect(await storage.readAsset(origin, '/chunk-new.js')).toBeDefined()
  })

  it('goes on past an app whose prune fails, and prunes each app once', async () => {
    const first = 'https://prune-fails.example'
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { storage, restore } = await restoredWithLeftovers(first)
    const second = 'https://prune-goes-on.example'
    await pinApp(storage, second, FILES_V2)
    await storage.writeAsset(second, '/chunk-old.js', utf8('left by v1'))
    await restore.restorePinnedServing(storage)
    const queue = recordingQueue()

    await restore.pruneRestoredApps(async (origin, task) => origin === first ? await Promise.reject(new Error('the queue broke')) : await queue.inQueue(origin, task))
    await restore.pruneRestoredApps(queue.inQueue)

    expect(error.mock.calls.filter((call) => String(call[0]).includes('could not prune'))).toHaveLength(1)
    expect(await storage.readAsset(second, '/chunk-old.js')).toBeUndefined()
    expect(queue.log).toEqual([`enter ${second}`, `leave ${second}`])
  })
})
