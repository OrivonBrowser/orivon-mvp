// Two fetches of one origin at once, against the real node storage: each keeps
// its own staged files, so neither a finishing nor a failing fetch takes the
// other's bytes away before they are installed.

import { mkdtemp, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parsePinRecord } from '../../../broker/policy/pin.js'
import { appRootDirectoryName } from '../../cache/storage.js'
import { nodeLoaderStorage } from '../../cache/node-storage.js'
import { createLoader } from '../../index.js'
import { fetchBundle } from '../bundle.js'
import type { Fetch, FetchBundleResult } from '../bundle.js'
import { MANIFEST_URL, ORIGIN, PUBLIC_RESOLVER, manifestJson, stubFetch, utf8 } from '../../tests/test-helpers.js'
import type { RouteSpec } from '../../tests/test-helpers.js'

const FILES: Record<string, string> = { 'index.html': '<h1>home</h1>', 'app.js': 'console.log("app")', 'style.css': 'body { margin: 0 }' }

function routes (overrides: Record<string, RouteSpec> = {}): Record<string, RouteSpec> {
  const table: Record<string, RouteSpec> = {
    [MANIFEST_URL]: { body: utf8(manifestJson({ entry: 'index.html', assets: ['app.js', 'style.css'] })) },
    ...Object.fromEntries(Object.entries(FILES).map(([path, text]) => [`${ORIGIN}/${path}`, { body: utf8(text) }]))
  }
  return { ...table, ...overrides }
}

/** A fetch that holds the first answer for `heldUrl` until `release` is called, and says when that request arrived. */
function holdingFirst (table: Record<string, RouteSpec>, heldUrl: string): { fetchFn: Fetch, arrived: Promise<void>, release: () => void } {
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  let arrive = (): void => {}
  const arrived = new Promise<void>((resolve) => { arrive = resolve })
  let held = false
  const inner = stubFetch(table)
  const fetchFn: Fetch = async (url, pinnedAddresses, signal) => {
    if (url === heldUrl && !held) {
      held = true
      arrive()
      await gate
    }
    return await inner(url, pinnedAddresses, signal)
  }
  return { fetchFn, arrived, release }
}

async function freshStorage (): Promise<{ storage: ReturnType<typeof nodeLoaderStorage>, appDir: string }> {
  const userData = await mkdtemp(join(tmpdir(), 'orivon-concurrent-fetch-'))
  return { storage: nodeLoaderStorage(userData), appDir: join(userData, 'apps', appRootDirectoryName(ORIGIN)) }
}

function installed (result: FetchBundleResult): Extract<FetchBundleResult, { ok: true }> {
  if (!result.ok) throw new Error(`fetch did not succeed: ${'reason' in result ? result.reason : ''}`)
  return result
}

describe('two fetches of one origin at once', () => {
  it('both succeed and either installs a whole tree, even when the second starts while the first is mid-asset', async () => {
    const { storage } = await freshStorage()
    const slow = holdingFirst(routes(), `${ORIGIN}/app.js`)
    const first = fetchBundle(slow.fetchFn, ORIGIN, PUBLIC_RESOLVER, storage)
    await slow.arrived
    const second = installed(await fetchBundle(stubFetch(routes()), ORIGIN, PUBLIC_RESOLVER, storage))
    slow.release()
    const firstResult = installed(await first)

    const loader = createLoader({ fetch: stubFetch(routes()), resolve: PUBLIC_RESOLVER, storage, now: () => 1 })
    const outcome = await loader.installFetched(firstResult.canonicalOrigin, firstResult.manifest, firstResult.tree, firstResult.entries, firstResult.declaration, undefined)
    expect(outcome.outcome).toBe('installed')
    for (const [path, text] of Object.entries(FILES)) expect(new TextDecoder().decode(await storage.readAsset(ORIGIN, `/${path}`))).toBe(text)
    expect(parsePinRecord(await storage.readPin(ORIGIN))?.bundleHash).toBe(firstResult.tree.root)
    expect(second.tree.root).toBe(firstResult.tree.root)
  })

  it('a fetch that fails takes none of the other fetch\'s staged files with it', async () => {
    const { storage, appDir } = await freshStorage()
    const slow = holdingFirst(routes(), `${ORIGIN}/app.js`)
    const kept = fetchBundle(slow.fetchFn, ORIGIN, PUBLIC_RESOLVER, storage)
    await slow.arrived
    const failing = await fetchBundle(stubFetch(routes({ [`${ORIGIN}/style.css`]: { status: 404, body: utf8('') } })), ORIGIN, PUBLIC_RESOLVER, storage)
    expect(failing.ok).toBe(false)
    slow.release()
    const result = installed(await kept)

    const loader = createLoader({ fetch: stubFetch(routes()), resolve: PUBLIC_RESOLVER, storage, now: () => 1 })
    expect((await loader.installFetched(result.canonicalOrigin, result.manifest, result.tree, result.entries, result.declaration, undefined)).outcome).toBe('installed')
    for (const [path, text] of Object.entries(FILES)) expect(new TextDecoder().decode(await storage.readAsset(ORIGIN, `/${path}`))).toBe(text)
    expect(await readdir(appDir)).not.toContain('staging')
  })
})
