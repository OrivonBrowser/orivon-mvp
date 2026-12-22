// What a start checks of a pinned app, and the verification of its whole tree that is left for before its first answer.

import { describe, expect, it, vi } from 'vitest'
import { bundleTree } from '../../../broker/policy/bundle-hash.js'
import { fromBundleTree } from '../../../broker/policy/pin.js'
import type { PinRecord } from '../../../broker/policy/pin.js'
import { createAppRequestHandler, resolveBundleAtStart, resolveVerifiedBundle } from '../serve.js'
import type { AuthoriseReach, ReachDial } from '../serve.js'
import { manifestJson, memoryStorage, ORIGIN, utf8 } from '../../tests/test-helpers.js'

async function installedStorage (manifest: string = manifestJson()): Promise<{ storage: ReturnType<typeof memoryStorage>, pin: PinRecord }> {
  const entries = [
    { path: '/.well-known/orivon.json', content: utf8(manifest) },
    { path: '/index.html', content: utf8('<h1>hello orivon</h1>') },
    { path: '/app.js', content: utf8('console.log("hi")') }
  ]
  const tree = await bundleTree(entries)
  const pin = fromBundleTree(ORIGIN, tree.root, tree.assets, '1.0.0', 0)
  const storage = memoryStorage()
  for (const entry of entries) await storage.writeAsset(ORIGIN, entry.path, entry.content)
  await storage.writePin(ORIGIN, pin)
  return { storage, pin }
}

describe('resolveBundleAtStart', () => {
  it('answers with the pin and the manifest without reading any other file, and without hashing the tree', async () => {
    const { storage } = await installedStorage()

    const resolved = await resolveBundleAtStart(storage, ORIGIN)

    expect(resolved.ok && resolved.manifest.entry).toBe('index.html')
    expect(storage.readAssetStream).not.toHaveBeenCalled()
    expect(storage.openAsset).not.toHaveBeenCalled()
    expect(vi.mocked(storage.readAsset).mock.calls.map(([, path]) => path)).toEqual(['/.well-known/orivon.json'])
  })

  it('reads no pin when it is given the one already parsed, and resolves it as it would the one it reads', async () => {
    const { storage, pin } = await installedStorage()

    const resolved = await resolveBundleAtStart(storage, ORIGIN, pin)

    expect(storage.readPin).not.toHaveBeenCalled()
    expect(resolved).toEqual(await resolveBundleAtStart(storage, ORIGIN))
    expect(resolved.ok).toBe(true)
  })

  it('does not notice a changed asset, which is the whole-tree verification\'s to find', async () => {
    const { storage } = await installedStorage()
    await storage.writeAsset(ORIGIN, '/app.js', utf8('tampered after pinning'))

    expect((await resolveBundleAtStart(storage, ORIGIN)).ok).toBe(true)
    expect((await resolveVerifiedBundle(storage, ORIGIN)).ok).toBe(false)
  })

  it('refuses a manifest whose bytes are not the pinned leaf, and says nothing was read from it', async () => {
    const { storage } = await installedStorage()
    await storage.writeAsset(ORIGIN, '/.well-known/orivon.json', utf8(manifestJson({ capabilities: { net: { tcp: { connect: ['evil.example:443'] } } } })))

    expect(await resolveBundleAtStart(storage, ORIGIN)).toEqual({ ok: false, reason: 'the cached manifest is not the file the pin names' })
  })

  it('refuses a pin whose leaves do not produce its own bundle hash', async () => {
    const { storage, pin } = await installedStorage()
    await storage.writePin(ORIGIN, { ...pin, bundleHash: `sha256:${'0'.repeat(64)}` })

    const resolved = await resolveBundleAtStart(storage, ORIGIN)

    expect(resolved.ok).toBe(false)
    expect(storage.readAsset).not.toHaveBeenCalled()
  })

  it('refuses an origin that was never pinned', async () => {
    expect(await resolveBundleAtStart(memoryStorage(), ORIGIN)).toEqual({ ok: false, reason: 'this origin has no valid cached bundle' })
  })

  // A manifest this build refuses stops the site loading; the reason is the parser's own, so the log and a report say which part of the manifest it refused, as they do for a site read from the network.
  it.each([resolveBundleAtStart, resolveVerifiedBundle])('says why a pinned manifest this build refuses is not read back: it declares a router port for a site', async (resolve) => {
    const { storage } = await installedStorage(manifestJson({ capabilities: { net: { tcp: { router: ['49152-65151'] } } } }))

    const resolved = await resolve(storage, ORIGIN)

    expect(resolved.ok).toBe(false)
    expect(!resolved.ok && resolved.reason).toMatch(/^the cached manifest could not be read back: .*net\.tcp\.router is refused/)
  })
})

describe('createAppRequestHandler -- the verification left for before the first answer', () => {
  /** A verification the test settles by hand, and how many times it was asked. */
  function pendingVerification (): { verify: () => Promise<boolean>, settle: (ok: boolean) => void, asked: () => number } {
    let asked = 0
    let settle: (ok: boolean) => void = () => {}
    const answer = new Promise<boolean>((resolve) => { settle = resolve })
    return { verify: async () => { asked++; return await answer }, settle: (ok) => { settle(ok) }, asked: () => asked }
  }

  it('answers nothing until the verification has, and then serves as it always did', async () => {
    const { storage } = await installedStorage()
    const resolved = await resolveBundleAtStart(storage, ORIGIN)
    const gate = pendingVerification()
    const handler = await createAppRequestHandler(storage, ORIGIN, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, resolved, undefined, gate.verify)

    let answered = false
    const response = handler(new Request(`${ORIGIN}/app.js`)).then((value) => { answered = true; return value })
    await new Promise((resolve) => { setTimeout(resolve, 20) })
    expect(answered).toBe(false)

    gate.settle(true)
    const served = await response
    expect(served.status).toBe(200)
    expect(await served.text()).toBe('console.log("hi")')
  })

  it('holds every request that comes before the answer, and asks no more once the answer was yes', async () => {
    const { storage } = await installedStorage()
    const resolved = await resolveBundleAtStart(storage, ORIGIN)
    const gate = pendingVerification()
    const handler = await createAppRequestHandler(storage, ORIGIN, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, resolved, undefined, gate.verify)

    const early = [handler(new Request(`${ORIGIN}/`)), handler(new Request(`${ORIGIN}/app.js`))]
    gate.settle(true)
    expect((await Promise.all(early)).map((response) => response.status)).toEqual([200, 200])
    expect(gate.asked()).toBe(2)

    expect((await handler(new Request(`${ORIGIN}/index.html`))).status).toBe(200)
    expect(gate.asked()).toBe(2)
  })

  it('denies every request of the run once it failed, a third-party one too, and never reaches the network', async () => {
    const { storage } = await installedStorage()
    const resolved = await resolveBundleAtStart(storage, ORIGIN)
    const authorise = vi.fn<AuthoriseReach>(async (host, port) => ({ allowed: true, host, port }) as unknown as Awaited<ReturnType<AuthoriseReach>>)
    const dial = vi.fn<ReachDial>(async () => new Response('from the network'))
    const handler = await createAppRequestHandler(storage, ORIGIN, undefined, undefined, authorise, dial, undefined, undefined, undefined, undefined, resolved, undefined, async () => false)

    const own = await handler(new Request(`${ORIGIN}/`))
    const asset = await handler(new Request(`${ORIGIN}/app.js`))
    const reach = await handler(new Request('https://granted.example/data'))

    expect([own.status, asset.status, reach.status]).toEqual([404, 404, 404])
    expect(await own.text()).toContain('failed re-verification')
    expect(authorise).not.toHaveBeenCalled()
    expect(dial).not.toHaveBeenCalled()
  })
})
