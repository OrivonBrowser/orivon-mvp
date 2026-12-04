import { beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { builtinThorchainBundle } from '../../../../../scripts/build/bundles/builtin-thorchain-bundle.js'
import { shippedRecord } from '../../../../../scripts/build/bundles/embed-bundle-plugin.js'
import { THORCHAIN_ORIGIN, THORNODE_CODE, THORNODE_DECLARATION, THORNODE_DECLARATION_ID, THORNODE_ENTRY, THORNODE_SCRIPT_PATH } from '../../integration/declaration.js'
import { MANIFEST_PATH } from '../../../../broker/policy/canonical-path.js'
import { resolveVerifiedBundle } from '../../../../loader/serve/serve.js'
import { HOST_SANDBOX, createHostHandler, sealVerdict } from '../../../../main/integration-host/host-handler.js'
import type { EmbeddedBundle } from '../../../../main/shipped-bundle/assemble.js'
import { embeddedStorage } from '../../../../main/shipped-bundle/storage.js'
import { assembleThorchain } from '../assemble.js'

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))
const request = (path: string): Request => new Request(`${THORCHAIN_ORIGIN}${path}`)
const SCRIPTS = { thornode: 'console.log("thornode")' }
const changed = (bundle: EmbeddedBundle, path: string): EmbeddedBundle => ({ ...bundle, files: { ...bundle.files, [path]: `${bundle.files[path] ?? ''} ` } })

describe('the files of the built-in THORChain node, pinned when the browser is built', () => {
  let bundle: EmbeddedBundle
  beforeAll(async () => { bundle = await assembleThorchain(SCRIPTS) })

  it('puts the same files under the same hash every time they are made', async () => {
    const again = await assembleThorchain(SCRIPTS)
    expect(again.bundleHash).toBe(bundle.bundleHash)
    expect(again.pin).toEqual(bundle.pin)
  })

  it('pins every file it carries, the manifest included, at the origin no site can hold', () => {
    expect(bundle.origin).toBe(THORCHAIN_ORIGIN)
    expect(bundle.pin.origin).toBe(THORCHAIN_ORIGIN)
    expect(bundle.pin.bundleHash).toBe(bundle.bundleHash)
    expect(bundle.pin.assets.map((asset) => asset.path).sort()).toEqual(Object.keys(bundle.files).sort())
    expect(Object.keys(bundle.files).sort()).toEqual([`/${THORNODE_ENTRY}`, MANIFEST_PATH, THORNODE_SCRIPT_PATH].sort())
  })

  it('declares the node in its manifest as a site that offers a network node would', async () => {
    const resolved = await resolveVerifiedBundle(embeddedStorage(bundle), THORCHAIN_ORIGIN)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.manifest.integrations).toEqual([THORNODE_DECLARATION])
    expect(THORNODE_DECLARATION.codes).toEqual([THORNODE_CODE])
  })

  it('refuses the bundle when one byte of any file differs from what was pinned', async () => {
    for (const path of Object.keys(bundle.files)) expect((await resolveVerifiedBundle(embeddedStorage(changed(bundle, path)), THORCHAIN_ORIGIN)).ok, path).toBe(false)
  })

  it('refuses a bundle whose pin names another hash than its files make', async () => {
    const forged: EmbeddedBundle = { ...bundle, pin: { ...bundle.pin, bundleHash: `sha256:${'0'.repeat(64)}` } }
    expect((await resolveVerifiedBundle(embeddedStorage(forged), THORCHAIN_ORIGIN)).ok).toBe(false)
  })

  it('serves nothing from a changed file, and serves the page under the sandbox every host page gets', async () => {
    const refused = await createHostHandler({ storage: embeddedStorage(changed(bundle, THORNODE_SCRIPT_PATH)), bundleHash: bundle.bundleHash }, THORCHAIN_ORIGIN)
    for (const path of [`/${THORNODE_ENTRY}`, THORNODE_SCRIPT_PATH]) expect((await refused(request(path))).status, path).toBe(404)
    const serve = await createHostHandler({ storage: embeddedStorage(bundle), bundleHash: bundle.bundleHash }, THORCHAIN_ORIGIN)
    const served = await serve(request(`/${THORNODE_ENTRY}`))
    expect(served.status).toBe(200)
    expect(served.headers.get('content-security-policy')).toContain(HOST_SANDBOX)
    expect(await served.text()).toContain(THORNODE_SCRIPT_PATH)
  })

  it('lets nothing leave the session but the integration\'s own origin, and cannot be written into', async () => {
    expect(sealVerdict(`${THORCHAIN_ORIGIN}${THORNODE_SCRIPT_PATH}`, THORCHAIN_ORIGIN)).toBe('allow')
    for (const url of ['https://example.com/', 'http://127.0.0.1:8545/', 'wss://example.com/socket', 'https://thorchain.orivon.invalid.example.com/']) expect(sealVerdict(url, THORCHAIN_ORIGIN), url).toBe('cancel')
    const storage = embeddedStorage(bundle)
    await expect(storage.writeAsset(THORCHAIN_ORIGIN, THORNODE_SCRIPT_PATH, new Uint8Array([1]))).rejects.toThrow('read-only')
    expect(await storage.readPin('https://example.com')).toBeUndefined()
    expect(await storage.listPinnedOrigins()).toEqual([THORCHAIN_ORIGIN])
  })
})

describe('the script the build makes from the source', () => {
  const REACHES = ['XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'RTCPeerConnection', 'WebTransport', 'SharedWorker', 'new Worker(']

  it('is a page script that asks for the network in one place, and reports the size of what it carries', async () => {
    const made = await builtinThorchainBundle(ROOT)
    const script = made.files[THORNODE_SCRIPT_PATH] ?? ''
    expect(script.length).toBeGreaterThan(1000)
    for (const reach of REACHES) expect(script.includes(reach), `the THORChain script names ${reach}`).toBe(false)
    // The one request the page makes goes out through its own `fetch`; the clients it is handed to only call what they were given.
    expect(script.match(/globalThis\.fetch\(/g)).toHaveLength(1)
    expect((await resolveVerifiedBundle(embeddedStorage(made), THORCHAIN_ORIGIN)).ok).toBe(true)
  }, 60_000)

  it('names the node under its own declaration id for the provider that judges it', async () => {
    const made = await builtinThorchainBundle(ROOT)
    const record = shippedRecord('builtin-thorchain', THORNODE_DECLARATION_ID, made)
    expect(record.id).toBe(`integration:${made.bundleHash.slice('sha256:'.length)}#${THORNODE_DECLARATION_ID}`)
    expect(record.origin).toBe(THORCHAIN_ORIGIN)
  }, 60_000)
})
