import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { fetchManifestAtRoot } from '../../../loader/fetch/manifest-at-root.js'
import { ORIGIN } from '../../../loader/tests/test-helpers.js'
import { bundlesNamedBy, createIntegrationBundles } from '../../integrations/integration-bundles.js'
import { createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { FILES_RESOLVER, filesFetch } from '../../shipped-bundle/files-fetch.js'
import { checkSnapshot } from '../snapshot.js'
import { readPacketFolder } from '../store.js'
import { filesServedBy, listedFrom } from './site-fixture.js'

const rigs: Rig[] = []
const rig = (): Rig => {
  const made = createRig({ site: { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } } })
  rigs.push(made)
  return made
}
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

describe('the files a build carries for a pre-installed site', () => {
  it('are carried when they hash to the list, every listed id is declared and every listed file is there', async () => {
    const { site, read } = await listedFrom(rig(), ['trade'])
    const carried = await checkSnapshot(site, (await read?.())!)
    expect([...carried.keys()].sort()).toEqual(['/.well-known/orivon.json', '/index.html', '/trade.json'])
  })

  it('fail the build when they are not the files the list records', async () => {
    const made = rig()
    const { site } = await listedFrom(made, ['trade'])
    const files = filesServedBy(made)
    files.set('/index.html', new TextEncoder().encode('<!doctype html><title>changed</title>'))
    await expect(checkSnapshot(site, files)).rejects.toThrow(/hash to sha256:[0-9a-f]+, not the/)
  })

  it('fail the build when a listed id is not declared in the manifest, or none is listed', async () => {
    const made = rig()
    const { site } = await listedFrom(made, ['trade'])
    await expect(checkSnapshot({ ...site, ids: ['trade', 'missing'] }, filesServedBy(made))).rejects.toThrow(/declares no integration missing/)
    await expect(checkSnapshot({ ...site, ids: [] }, filesServedBy(made))).rejects.toThrow(/no integration is listed/)
  })

  it('fail the build when a file the manifest lists, or the manifest, is not in the folder', async () => {
    const made = rig()
    const { site } = await listedFrom(made, ['trade'])
    const withoutFile = filesServedBy(made)
    withoutFile.delete('/trade.json')
    await expect(checkSnapshot(site, withoutFile)).rejects.toThrow(/lists trade\.json, which the files do not hold/)
    const withoutManifest = filesServedBy(made)
    withoutManifest.delete(MANIFEST_PATH)
    await expect(checkSnapshot(site, withoutManifest)).rejects.toThrow(/hold no \/\.well-known\/orivon\.json/)
  })

  it('leave out a file the manifest does not list, and keep the site\'s own hash tree', async () => {
    const made = rig()
    const { site } = await listedFrom(made, ['trade'])
    const files = filesServedBy(made)
    files.set('/other.html', new TextEncoder().encode('not listed'))
    files.set('/.well-known/orivon-ddoc.json', new TextEncoder().encode('{}'))
    expect([...(await checkSnapshot(site, files)).keys()].sort()).toEqual(['/.well-known/orivon-ddoc.json', '/.well-known/orivon.json', '/index.html', '/trade.json'])
  })
})

describe('the site served from its snapshot', () => {
  it('is read, fetched, verified and staged by the loader\'s own path to the hash the list records', async () => {
    const made = rig()
    const { site, read: carried } = await listedFrom(made, ['trade'])
    const fetch = filesFetch(ORIGIN, await checkSnapshot(site, (await carried?.())!))
    const read = await fetchManifestAtRoot(fetch, FILES_RESOLVER, ORIGIN, undefined)
    expect(read.kind).toBe('app')
    if (read.kind !== 'app') return
    const bundles = createIntegrationBundles({ userData: made.userData, fetch, resolve: FILES_RESOLVER, now: () => 5, named: () => bundlesNamedBy(made.integrations.grants) })
    const staged = await bundles.stage({ kind: 'app', canonicalOrigin: ORIGIN, manifest: read.manifest, bytes: read.bytes, content: undefined }, `${ORIGIN}/`)
    expect(staged.ok).toBe(true)
    if (!staged.ok) return
    expect(staged.tree.root).toBe(site.bundleHash)
    await staged.discard()
  })
})

describe('the files of a packet store folder', () => {
  const folders: string[] = []
  afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

  /** What the rig serves, written to a folder of its own the way the build writes it, and the folder. */
  const written = async (made: Rig): Promise<{ site: Awaited<ReturnType<typeof listedFrom>>['site'], folder: string }> => {
    const { site } = await listedFrom(made, ['trade'])
    const folder = mkdtempSync(join(tmpdir(), 'orivon-packet-store-'))
    folders.push(folder)
    for (const [path, bytes] of filesServedBy(made)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), bytes)
    }
    return { site, folder }
  }

  it('are read by canonical path and carried when they are the files the list records', async () => {
    const { site, folder } = await written(rig())
    const read = await readPacketFolder(folder)
    expect([...read.keys()].sort()).toEqual(['/.well-known/orivon.json', '/index.html', '/trade.json'])
    expect([...(await checkSnapshot(site, read)).keys()].sort()).toEqual(['/.well-known/orivon.json', '/index.html', '/trade.json'])
  })

  it('are refused when a file changed after its hash was taken, or went missing', async () => {
    const { site, folder } = await written(rig())
    writeFileSync(join(folder, 'index.html'), '<!doctype html><title>changed</title>')
    await expect(checkSnapshot(site, await readPacketFolder(folder))).rejects.toThrow(/hash to sha256:[0-9a-f]+, not the/)
    rmSync(join(folder, 'trade.json'))
    await expect(checkSnapshot(site, await readPacketFolder(folder))).rejects.toThrow(/lists trade\.json, which the files do not hold/)
  })

  it('cannot be read when there is no folder, or nothing in it', async () => {
    const { folder } = await written(rig())
    await expect(readPacketFolder(join(folder, 'absent'))).rejects.toThrow(/ENOENT/)
    const empty = mkdtempSync(join(tmpdir(), 'orivon-packet-store-'))
    folders.push(empty)
    await expect(readPacketFolder(empty)).rejects.toThrow(/holds no file/)
  })
})
