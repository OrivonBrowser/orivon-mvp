import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { originHash } from '../../../broker/grants/origin-hash.js'
import { rewritePinFormat } from '../../../loader/cache/pin-format.js'
import { createIntegrationBundles } from '../integration-bundles.js'

// What moves, keeps or removes a tree of the integrations' bundle store waits while the one-time rewrite of the stored pins runs over its folder:
// the rewrite renames the pin of the tree and of each kept one, and a tree gone or moved under it would leave a record half rewritten.

const SITE = 'https://site.example'
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

describe('the integrations\' bundle store while the stored pins are rewritten', () => {
  it('holds a release, a prune, a restore and a settle until the rewrite ends, and then does them', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'bundle-wait-'))
    roots.push(userData)
    const root = join(userData, 'integrations', 'bundles')
    const folder = join(root, originHash(SITE))
    mkdirSync(join(folder, 'kept', 'c'.repeat(64)), { recursive: true })
    writeFileSync(join(folder, 'pin.json'), JSON.stringify({ schema: 2 }))
    const bundles = createIntegrationBundles({ userData, fetch: (async () => { throw new Error('no network') }) as never, resolve: (async () => []) as never, now: () => 1, named: () => new Set() })

    let letGo: () => void = () => {}
    const held = new Promise<void>((resolve) => { letGo = resolve })
    const rewrite = rewritePinFormat({ apps: join(userData, 'apps'), bundles: root, now: () => 1, log: () => {}, afterStaging: async () => { await held } })
    // The rewrite stages nothing here, but it stops at the point after staging until the test lets it go.
    const events: string[] = []
    const calls = [
      bundles.prune(SITE).then(() => { events.push('prune') }),
      bundles.settle(SITE).then(() => { events.push('settle') }),
      bundles.restore(SITE, `sha256:${'c'.repeat(64)}`).then(() => { events.push('restore') }),
      bundles.release(SITE).then(() => { events.push('release') })
    ]
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(events, 'nothing ran while the rewrite held the folder').toEqual([])
    expect(existsSync(folder), 'and the folder is still there').toBe(true)
    letGo()
    await Promise.all([rewrite, ...calls])
    expect(events.sort()).toEqual(['prune', 'release', 'restore', 'settle'])
    expect(existsSync(folder)).toBe(false)
  })

  it('holds the pin of a fetched bundle until the rewrite ends: the write of a new pin never lands between the rewrite\'s read of the old one and its rename', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'bundle-wait-'))
    roots.push(userData)
    const root = join(userData, 'integrations', 'bundles')
    mkdirSync(join(root, originHash(SITE)), { recursive: true })
    const bundles = createIntegrationBundles({ userData, fetch: (async () => { throw new Error('no network') }) as never, resolve: (async () => []) as never, now: () => 1, named: () => new Set() })

    let letGo: () => void = () => {}
    const held = new Promise<void>((resolve) => { letGo = resolve })
    const rewrite = rewritePinFormat({ apps: join(userData, 'apps'), bundles: root, now: () => 1, log: () => {}, afterStaging: async () => { await held } })
    // The bundle is read first when the pin starts, so a read of it is the start of the pin's work: it must not happen while the rewrite holds the folder.
    const events: string[] = []
    const bundle = { get canonicalOrigin (): string { events.push('the pin began'); throw new Error('no bundle in this test') } }
    const pinned = bundles.pin(bundle as never).catch(() => { events.push('the pin ended') })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(events, 'the pin waited').toEqual([])
    letGo()
    await Promise.all([rewrite, pinned])
    expect(events).toEqual(['the pin began', 'the pin ended'])
  })
})
