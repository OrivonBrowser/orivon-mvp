import { describe, expect, it, vi } from 'vitest'
import { bundleTree } from '../../../broker/policy/bundle-hash.js'
import { fromBundleTree } from '../../../broker/policy/pin.js'
import { pinHoldsItsBundleHash, readManifestAgainstPin, verifyOnFirstUse, verifyPinnedTree } from '../verify.js'
import { memoryStorage, ORIGIN, utf8 } from '../../tests/test-helpers.js'

async function realPin (): Promise<{ pin: ReturnType<typeof fromBundleTree>, entries: Array<{ path: string, content: Uint8Array }> }> {
  const entries = [
    { path: '/.well-known/orivon.json', content: utf8('{"orivonApiVersion":0}') },
    { path: '/index.html', content: utf8('<h1>hi</h1>') },
    { path: '/app.js', content: utf8('console.log(1)') }
  ]
  const tree = await bundleTree(entries)
  const pin = fromBundleTree(ORIGIN, tree.root, tree.assets, '1.0.0', 0)
  return { pin, entries }
}

describe('verifyPinnedTree', () => {
  it('passes when every pinned asset is still readable and hashes to the pinned root', async () => {
    const { pin, entries } = await realPin()
    const storage = memoryStorage()
    for (const entry of entries) await storage.writeAsset(ORIGIN, entry.path, entry.content)

    expect(await verifyPinnedTree(storage, ORIGIN, pin)).toBe(true)
  })

  it('fails when a pinned asset\'s bytes changed on disk since it was pinned -- the ADR-0007 property this file exists for', async () => {
    const { pin, entries } = await realPin()
    const storage = memoryStorage()
    for (const entry of entries) await storage.writeAsset(ORIGIN, entry.path, entry.content)
    // Tamper with one asset directly on the backing store, bypassing writeAsset --
    // models a file edited on disk between runs, not a fresh install.
    await storage.writeAsset(ORIGIN, '/app.js', utf8('console.log("tampered")'))

    expect(await verifyPinnedTree(storage, ORIGIN, pin)).toBe(false)
  })

  it('fails when a pinned asset is missing entirely', async () => {
    const { pin, entries } = await realPin()
    const storage = memoryStorage()
    // Write every asset EXCEPT one -- models a file deleted from disk since it was pinned.
    for (const entry of entries) {
      if (entry.path !== '/app.js') await storage.writeAsset(ORIGIN, entry.path, entry.content)
    }

    expect(await verifyPinnedTree(storage, ORIGIN, pin)).toBe(false)
  })

  it('fails, not throws, for a different origin entirely (nothing written there)', async () => {
    const { pin } = await realPin()
    const storage = memoryStorage()

    expect(await verifyPinnedTree(storage, 'https://someone-else.example', pin)).toBe(false)
  })
})

async function installed (): Promise<{ pin: Awaited<ReturnType<typeof realPin>>['pin'], storage: ReturnType<typeof memoryStorage> }> {
  const { pin, entries } = await realPin()
  const storage = memoryStorage()
  for (const entry of entries) await storage.writeAsset(ORIGIN, entry.path, entry.content)
  return { pin, storage }
}

describe('pinHoldsItsBundleHash', () => {
  it('is true when the pin\'s own leaves produce its bundle hash, without reading any file', async () => {
    const { pin, storage } = await installed()

    expect(await pinHoldsItsBundleHash(pin)).toBe(true)
    expect(storage.readAsset).not.toHaveBeenCalled()
    expect(storage.readAssetStream).not.toHaveBeenCalled()
  })

  it('is false when one recorded leaf was changed, or the bundle hash was', async () => {
    const { pin } = await installed()
    const otherLeaf = pin.assets[0]?.leaf === pin.assets[1]?.leaf ? pin.assets[2]?.leaf : pin.assets[1]?.leaf
    const swapped = { ...pin, assets: [{ ...pin.assets[0]!, leaf: otherLeaf! }, ...pin.assets.slice(1)] }
    const rehashed = { ...pin, bundleHash: `sha256:${'0'.repeat(64)}` }

    expect(await pinHoldsItsBundleHash(swapped)).toBe(false)
    expect(await pinHoldsItsBundleHash(rehashed)).toBe(false)
  })
})

describe('readManifestAgainstPin', () => {
  it('returns the manifest\'s bytes when they hash to the pin\'s manifest leaf, and reads that one file only', async () => {
    const { pin, storage } = await installed()

    const bytes = await readManifestAgainstPin(storage, ORIGIN, pin)

    expect(new TextDecoder().decode(bytes)).toBe('{"orivonApiVersion":0}')
    expect(storage.readAssetStream).not.toHaveBeenCalled()
    expect(vi.mocked(storage.readAsset).mock.calls.map(([, path]) => path)).toEqual(['/.well-known/orivon.json'])
  })

  it('does not look at any other file: a changed asset still leaves the manifest readable', async () => {
    const { pin, storage } = await installed()
    await storage.writeAsset(ORIGIN, '/app.js', utf8('console.log("tampered")'))

    expect(await readManifestAgainstPin(storage, ORIGIN, pin)).toBeDefined()
  })

  it('is undefined when the manifest\'s bytes changed, or the file is gone', async () => {
    const { pin, storage } = await installed()
    await storage.writeAsset(ORIGIN, '/.well-known/orivon.json', utf8('{"orivonApiVersion":1}'))
    expect(await readManifestAgainstPin(storage, ORIGIN, pin)).toBeUndefined()

    expect(await readManifestAgainstPin(memoryStorage(), ORIGIN, pin)).toBeUndefined()
  })
})

describe('verifyOnFirstUse', () => {
  it('reads nothing until it is first called, and then verifies the whole tree once however many ask', async () => {
    const { pin, storage } = await installed()
    const verify = verifyOnFirstUse(storage, ORIGIN, pin, async () => {})
    expect(storage.readAssetStream).not.toHaveBeenCalled()

    const answers = await Promise.all([verify(), verify(), verify()])
    await verify()

    expect(answers).toEqual([true, true, true])
    expect(storage.readAssetStream).toHaveBeenCalledTimes(pin.assets.length)
  })

  it('answers false for a changed asset and runs the failure handler once, before anyone is told', async () => {
    const { pin, storage } = await installed()
    await storage.writeAsset(ORIGIN, '/app.js', utf8('console.log("tampered")'))
    const events: string[] = []
    const verify = verifyOnFirstUse(storage, ORIGIN, pin, async () => { events.push('handled') })

    const answers = await Promise.all([verify().then((ok) => { events.push(`told ${String(ok)}`); return ok }), verify()])
    await verify()

    expect(answers).toEqual([false, false])
    expect(events).toEqual(['handled', 'told false'])
  })

  it('still answers false when the failure handler itself fails', async () => {
    const { pin, storage } = await installed()
    await storage.writeAsset(ORIGIN, '/app.js', utf8('console.log("tampered")'))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await verifyOnFirstUse(storage, ORIGIN, pin, async () => { throw new Error('disk full') })()).toBe(false)

    logged.mockRestore()
  })
})
