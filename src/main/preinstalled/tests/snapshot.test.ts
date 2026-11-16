import { afterEach, describe, expect, it } from 'vitest'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { fetchManifestAtRoot } from '../../../loader/fetch/manifest-at-root.js'
import { ORIGIN } from '../../../loader/tests/test-helpers.js'
import { bundlesNamedBy, createIntegrationBundles } from '../../integrations/integration-bundles.js'
import { createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { SNAPSHOT_RESOLVER, assembleSnapshot, checkSnapshot, snapshotFetch, snapshotFiles } from '../snapshot.js'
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
    const { site, snapshot } = await listedFrom(rig(), ['trade'])
    expect(Object.keys(snapshot?.files ?? {}).sort()).toEqual(['/.well-known/orivon.json', '/index.html', '/trade.json'])
    await expect(checkSnapshot(site, snapshotFiles(snapshot!))).resolves.toBeUndefined()
  })

  it('fail the build when they are not the files the list records', async () => {
    const made = rig()
    const { site } = await listedFrom(made, ['trade'])
    const files = filesServedBy(made)
    files.set('/index.html', new TextEncoder().encode('<!doctype html><title>changed</title>'))
    await expect(assembleSnapshot(site, files)).rejects.toThrow(/hash to sha256:[0-9a-f]+, not the/)
  })

  it('fail the build when a listed id is not declared in the manifest, or none is listed', async () => {
    const made = rig()
    const { site } = await listedFrom(made, ['trade'])
    await expect(assembleSnapshot({ ...site, ids: ['trade', 'missing'] }, filesServedBy(made))).rejects.toThrow(/declares no integration missing/)
    await expect(assembleSnapshot({ ...site, ids: [] }, filesServedBy(made))).rejects.toThrow(/no integration is listed/)
  })

  it('fail the build when a file the manifest lists, or the manifest, is not in the folder', async () => {
    const made = rig()
    const { site } = await listedFrom(made, ['trade'])
    const withoutFile = filesServedBy(made)
    withoutFile.delete('/trade.json')
    await expect(assembleSnapshot(site, withoutFile)).rejects.toThrow(/lists trade\.json, which the files do not hold/)
    const withoutManifest = filesServedBy(made)
    withoutManifest.delete(MANIFEST_PATH)
    await expect(assembleSnapshot(site, withoutManifest)).rejects.toThrow(/hold no \/\.well-known\/orivon\.json/)
  })

  it('leave out a file the manifest does not list, and keep the site\'s own hash tree', async () => {
    const made = rig()
    const { site } = await listedFrom(made, ['trade'])
    const files = filesServedBy(made)
    files.set('/other.html', new TextEncoder().encode('not listed'))
    files.set('/.well-known/orivon-ddoc.json', new TextEncoder().encode('{}'))
    expect(Object.keys((await assembleSnapshot(site, files)).files).sort()).toEqual(['/.well-known/orivon-ddoc.json', '/.well-known/orivon.json', '/index.html', '/trade.json'])
  })
})

describe('the site served from its snapshot', () => {
  it('answers the files it holds and finds nothing else, and answers for no other origin', async () => {
    const { snapshot } = await listedFrom(rig(), ['trade'])
    const fetch = snapshotFetch(ORIGIN, snapshotFiles(snapshot!))
    const signal = new AbortController().signal
    expect((await fetch(`${ORIGIN}/trade.json`, [], signal)).status).toBe(200)
    expect((await fetch(`${ORIGIN}/missing.html`, [], signal)).status).toBe(404)
    await expect(fetch('https://other.example/trade.json', [], signal)).rejects.toThrow(/cannot answer for/)
  })

  it('is read, fetched, verified and staged by the loader\'s own path to the hash the list records', async () => {
    const made = rig()
    const { site, snapshot } = await listedFrom(made, ['trade'])
    const fetch = snapshotFetch(ORIGIN, snapshotFiles(snapshot!))
    const read = await fetchManifestAtRoot(fetch, SNAPSHOT_RESOLVER, ORIGIN, undefined)
    expect(read.kind).toBe('app')
    if (read.kind !== 'app') return
    const bundles = createIntegrationBundles({ userData: made.userData, fetch, resolve: SNAPSHOT_RESOLVER, now: () => 5, named: () => bundlesNamedBy(made.integrations.grants) })
    const staged = await bundles.stage({ kind: 'app', canonicalOrigin: ORIGIN, manifest: read.manifest, bytes: read.bytes, content: undefined }, `${ORIGIN}/`)
    expect(staged.ok).toBe(true)
    if (!staged.ok) return
    expect(staged.tree.root).toBe(site.bundleHash)
    await staged.discard()
  })
})
