// What a start checks of each installed app, the verification of the rest of its files before its first answer of the run, and the
// mark a failure of it leaves so the next start verifies in full before serving the app.

import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { bundleTree } from '../../../broker/policy/bundle-hash.js'
import { fromBundleTree } from '../../../broker/policy/pin.js'
import { createBroker } from '../../../broker/index.js'
import { baseDeps, manifestWith, memoryLedgerStorage } from '../../../broker/tests/index.test-helpers.js'
import { nodeLoaderStorage } from '../../cache/node-storage.js'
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

const FILES = { '/index.html': '<h1>hi</h1>', '/app.js': 'console.log("hi")', '/chunk.js': 'export const chunk = 1' }

async function pinApp (storage: Storage, origin: string, manifest: Record<string, unknown> = {}, files: Record<string, string> = FILES): Promise<void> {
  const entries = [
    { path: '/.well-known/orivon.json', content: utf8(manifestJson(manifest)) },
    ...Object.entries(files).map(([path, text]) => ({ path, content: utf8(text) }))
  ]
  const tree = await bundleTree(entries)
  for (const entry of entries) await storage.writeAsset(origin, entry.path, entry.content)
  await storage.writePin(origin, fromBundleTree(origin, tree.root, tree.assets, '1.0.0', 0))
}

async function freshStorage (): Promise<Storage> {
  return nodeLoaderStorage(await mkdtemp(join(tmpdir(), 'orivon-deferred-')))
}

/** A start of the process: the loader's modules loaded afresh over a session of its own, as a restart has. */
async function start (): Promise<{ serve: typeof import('../serve.js') & typeof import('../restore.js'), session: FakeSession }> {
  vi.resetModules()
  const session = fakeSession()
  vi.doMock('electron', () => ({ session: { fromPartition: () => session } }))
  return { serve: { ...await import('../serve.js'), ...await import('../restore.js') }, session }
}

const handlerOf = (session: FakeSession): AppRequestHandler => {
  const handler = session.handlers.get('https')
  if (handler === undefined) throw new Error('no handler was registered')
  return handler
}

afterEach(() => {
  vi.doUnmock('electron')
  vi.restoreAllMocks()
})

describe('restorePinnedServing -- what a start checks', () => {
  it('reads the manifest of each app and no other file, and registers the app', async () => {
    const origin = 'https://start-reads.example'
    const storage = await freshStorage()
    await pinApp(storage, origin)
    const readAssetStream = vi.spyOn(storage, 'readAssetStream')
    const readAsset = vi.spyOn(storage, 'readAsset')
    const { serve, session } = await start()

    await serve.restorePinnedServing(storage)

    expect(readAssetStream).not.toHaveBeenCalled()
    expect(readAsset.mock.calls.map(([, path]) => path)).toEqual(['/.well-known/orivon.json'])
    expect(session.handlers.has('https')).toBe(true)
    expect(serve.isOriginServedFromCacheSync(origin)).toBe(true)
  })

  it('does not hydrate or serve an app whose manifest is not the pinned one, as before', async () => {
    const origin = 'https://start-manifest.example'
    const storage = await freshStorage()
    await pinApp(storage, origin)
    await storage.writeAsset(origin, '/.well-known/orivon.json', utf8(manifestJson({ name: 'Another App' })))
    const broker = createBroker(baseDeps({ ledgerStorage: memoryLedgerStorage() }))
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { serve, session } = await start()

    await serve.restorePinnedServing(storage, broker)

    expect(session.handlers.size).toBe(0)
    expect(serve.isOriginServedFromCacheSync(origin)).toBe(false)
    expect(broker.app.isRegisteredSync(origin)).toBe(false)
    expect(warned).toHaveBeenCalled()
  })

  it('answers nothing of an app that holds grants and whose files are damaged, also when the damage cannot be recorded', async () => {
    const origin = 'https://start-unmarked.example'
    const storage = await freshStorage()
    await pinApp(storage, origin)
    await storage.writeAsset(origin, '/.well-known/orivon.json', utf8('{ not a manifest'))
    storage.writeFullCheckMark = async () => { throw new Error('the disk is full') }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { serve, session } = await start()

    await serve.registerServingFor(storage, origin, { app: { hasGrantsSync: () => true, grants: async () => [] } } as never)

    expect((await handlerOf(session)(new Request(`${origin}/`))).status).toBe(404)
  })

  it('keeps going past an app that could not be restored, and checks the others', async () => {
    const storage = await freshStorage()
    await pinApp(storage, 'https://start-one.example')
    await pinApp(storage, 'https://start-two.example')
    await storage.writeAsset('https://start-one.example', '/.well-known/orivon.json', utf8('{ not a manifest'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { serve } = await start()

    await serve.restorePinnedServing(storage)

    expect(serve.isOriginServedFromCacheSync('https://start-one.example')).toBe(false)
    expect(serve.isOriginServedFromCacheSync('https://start-two.example')).toBe(true)
  })
})

describe('an app restored at a start -- the first answer of the run', () => {
  it('waits for the whole tree to be hashed, once however many requests come first', async () => {
    const origin = 'https://first-answer.example'
    const storage = await freshStorage()
    await pinApp(storage, origin)
    const { serve, session } = await start()
    await serve.restorePinnedServing(storage)
    const readAssetStream = vi.spyOn(storage, 'readAssetStream')

    const answers = await Promise.all([handlerOf(session)(new Request(`${origin}/`)), handlerOf(session)(new Request(`${origin}/app.js`))])
    await handlerOf(session)(new Request(`${origin}/chunk.js`))

    expect(answers.map((answer) => answer.status)).toEqual([200, 200])
    expect(readAssetStream).toHaveBeenCalledTimes(Object.keys(FILES).length + 1)
  })

  it('denies a request for a changed file and everything else the app is asked, for the rest of the run, and leaves the mark', async () => {
    const origin = 'https://first-answer-tampered.example'
    const storage = await freshStorage()
    await pinApp(storage, origin)
    await storage.writeAsset(origin, '/app.js', utf8('console.log("tampered")'))
    const writeUpdateCheck = vi.spyOn(storage, 'writeUpdateCheck')
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { serve, session } = await start()
    await serve.restorePinnedServing(storage)
    expect(await storage.readFullCheckMark(origin)).toBe(false)

    const first = await handlerOf(session)(new Request(`${origin}/chunk.js`))
    const later = [`${origin}/`, `${origin}/app.js`, 'https://elsewhere.example/data']
    const answers = await Promise.all(later.map(async (url) => await handlerOf(session)(new Request(url))))

    expect(first.status).toBe(404)
    expect(answers.map((answer) => answer.status)).toEqual([404, 404, 404])
    expect(serve.isOriginServedFromCacheSync(origin)).toBe(true)
    expect(await storage.readFullCheckMark(origin)).toBe(true)
    expect(writeUpdateCheck).toHaveBeenLastCalledWith(origin, undefined)
    expect(warned).toHaveBeenCalledTimes(1)
  })

  it('has hydrated the grants from the manifest it proved, and a granted third-party request is still denied', async () => {
    const origin = 'https://first-answer-granted.example'
    const capabilities = { net: { https: { connect: ['granted.example:443'] } } }
    const storage = await freshStorage()
    await pinApp(storage, origin, { capabilities })
    await storage.writeAsset(origin, '/app.js', utf8('console.log("tampered")'))
    const ledgerStorage = memoryLedgerStorage()
    const firstRun = createBroker(baseDeps({ ledgerStorage }))
    firstRun.registerApp(origin, manifestWith(capabilities))
    await firstRun.grant(origin, 'https.connect', ['granted.example:443'])
    const broker = createBroker(baseDeps({ ledgerStorage }))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { serve, session } = await start()

    await serve.restorePinnedServing(storage, broker)

    expect((await broker.app.grants(origin)).map((grant) => grant.capability)).toEqual(['https.connect'])
    const reach = await handlerOf(session)(new Request('https://granted.example/data'))
    expect(reach.status).toBe(404)
    expect(await reach.text()).toContain('failed re-verification')
  })
})

describe('an app a failed first answer marked', () => {
  /** The start in which a changed file was found, then the app's files as they are for the next one. */
  async function markedApp (origin: string): Promise<Storage> {
    const storage = await freshStorage()
    await pinApp(storage, origin)
    await storage.writeAsset(origin, '/app.js', utf8('console.log("tampered")'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { serve, session } = await start()
    await serve.restorePinnedServing(storage)
    await handlerOf(session)(new Request(`${origin}/`))
    expect(await storage.readFullCheckMark(origin)).toBe(true)
    return storage
  }

  it('is verified in full at the next start, and not served when it still fails, so its next visit reinstalls it', async () => {
    const origin = 'https://marked-fails.example'
    const storage = await markedApp(origin)
    const broker = createBroker(baseDeps({ ledgerStorage: memoryLedgerStorage() }))
    const readAssetStream = vi.spyOn(storage, 'readAssetStream')
    const { serve, session } = await start()

    await serve.restorePinnedServing(storage, broker)

    expect(readAssetStream).toHaveBeenCalled()
    expect(session.handlers.size).toBe(0)
    expect(serve.isOriginServedFromCacheSync(origin)).toBe(false)
    expect(broker.app.isRegisteredSync(origin)).toBe(false)
    expect(await storage.readFullCheckMark(origin)).toBe(true)
  })

  it('is served again, with the mark cleared, once a full verification passes', async () => {
    const origin = 'https://marked-passes.example'
    const storage = await markedApp(origin)
    await storage.writeAsset(origin, '/app.js', utf8(FILES['/app.js']))
    const { serve, session } = await start()

    await serve.restorePinnedServing(storage)

    expect(await storage.readFullCheckMark(origin)).toBe(false)
    const answer = await handlerOf(session)(new Request(`${origin}/app.js`))
    expect(await answer.text()).toBe(FILES['/app.js'])
  })

  it('has its mark cleared by a reinstall within the run', async () => {
    const origin = 'https://marked-reinstalled.example'
    const storage = await markedApp(origin)
    const { serve, session } = await start()
    await serve.restorePinnedServing(storage)
    expect(await storage.readFullCheckMark(origin)).toBe(true)

    await pinApp(storage, origin)
    await serve.registerServingFor(storage, origin)

    expect(await storage.readFullCheckMark(origin)).toBe(false)
    expect((await handlerOf(session)(new Request(`${origin}/app.js`))).status).toBe(200)
  })
})

describe('a pinned manifest that cannot be read at a start', () => {
  it('marks the app, so its next visit fetches it again', async () => {
    const origin = 'https://manifest-lost.example'
    const storage = await freshStorage()
    await pinApp(storage, origin)
    await storage.writeAsset(origin, '/.well-known/orivon.json', utf8('damaged'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { serve } = await start()

    await serve.restorePinnedServing(storage)

    expect(await storage.readFullCheckMark(origin)).toBe(true)
  })
})

describe('verifyDeferredTrees', () => {
  it('verifies every app of the start without a request, finds the damaged one, and leaves the healthy one answering at once', async () => {
    const storage = await freshStorage()
    await pinApp(storage, 'https://later-good.example')
    await pinApp(storage, 'https://later-bad.example')
    await storage.writeAsset('https://later-bad.example', '/chunk.js', utf8('tampered'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { serve } = await start()
    await serve.restorePinnedServing(storage)
    expect(await storage.readFullCheckMark('https://later-bad.example')).toBe(false)

    await serve.verifyDeferredTrees()

    expect(await storage.readFullCheckMark('https://later-bad.example')).toBe(true)
    expect(await storage.readFullCheckMark('https://later-good.example')).toBe(false)
    const readAssetStream = vi.spyOn(storage, 'readAssetStream')
    await serve.verifyDeferredTrees()
    expect(readAssetStream).not.toHaveBeenCalled()
  })

  it('does not hash an app a second time that a request already started on', async () => {
    const origin = 'https://later-shared.example'
    const storage = await freshStorage()
    await pinApp(storage, origin)
    const { serve, session } = await start()
    await serve.restorePinnedServing(storage)
    const readAssetStream = vi.spyOn(storage, 'readAssetStream')

    await Promise.all([handlerOf(session)(new Request(`${origin}/`)), serve.verifyDeferredTrees()])

    expect(readAssetStream).toHaveBeenCalledTimes(Object.keys(FILES).length + 1)
  })

  it('does not hold an app that was reinstalled since the start to the files it was restored with', async () => {
    const origin = 'https://later-reinstalled.example'
    const storage = await freshStorage()
    await pinApp(storage, origin)
    const { serve } = await start()
    await serve.restorePinnedServing(storage)

    await pinApp(storage, origin, {}, { '/index.html': '<h1>v2</h1>' })
    await serve.registerServingFor(storage, origin)
    const readAssetStream = vi.spyOn(storage, 'readAssetStream')
    await serve.verifyDeferredTrees()

    expect(readAssetStream).not.toHaveBeenCalled()
    expect(await storage.readFullCheckMark(origin)).toBe(false)
  })
})
