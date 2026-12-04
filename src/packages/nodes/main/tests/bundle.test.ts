import { beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { builtinNodesBundle, builtinNodesRecords } from '../../../../../scripts/build/bundles/builtin-nodes-bundle.js'
import { BITCOIN_DECLARATION, BITCOIN_ENTRY, BITCOIN_SCRIPT_PATH, NODES_DECLARATIONS, NODES_ORIGIN, PRICES_DECLARATION, PRICES_ENTRY, PRICES_SCRIPT_PATH } from '../../integration/declaration.js'
import { MANIFEST_PATH } from '../../../../broker/policy/canonical-path.js'
import { resolveVerifiedBundle } from '../../../../loader/serve/serve.js'
import { HOST_SANDBOX, createHostHandler, sealVerdict } from '../../../../main/integration-host/host-handler.js'
import type { EmbeddedBundle } from '../../../../main/shipped-bundle/assemble.js'
import { embeddedStorage } from '../../../../main/shipped-bundle/storage.js'
import { assembleNodes } from '../assemble.js'

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))
const request = (path: string): Request => new Request(`${NODES_ORIGIN}${path}`)
const SCRIPTS = { bitcoin: 'console.log("bitcoin")', prices: 'console.log("prices")' }
const changed = (bundle: EmbeddedBundle, path: string): EmbeddedBundle => ({ ...bundle, files: { ...bundle.files, [path]: `${bundle.files[path] ?? ''} ` } })

describe('the files of the built-in network nodes, pinned when the browser is built', () => {
  let bundle: EmbeddedBundle
  beforeAll(async () => { bundle = await assembleNodes(SCRIPTS) })

  it('puts the same files under the same hash every time they are made', async () => {
    const again = await assembleNodes(SCRIPTS)
    expect(again.bundleHash).toBe(bundle.bundleHash)
    expect(again.pin).toEqual(bundle.pin)
  })

  it('pins every file it carries, the manifest included, at the origin no site can hold', () => {
    expect(bundle.origin).toBe(NODES_ORIGIN)
    expect(bundle.pin.origin).toBe(NODES_ORIGIN)
    expect(bundle.pin.bundleHash).toBe(bundle.bundleHash)
    expect(bundle.pin.assets.map((asset) => asset.path).sort()).toEqual(Object.keys(bundle.files).sort())
    expect(Object.keys(bundle.files).sort()).toEqual([`/${BITCOIN_ENTRY}`, `/${PRICES_ENTRY}`, MANIFEST_PATH, BITCOIN_SCRIPT_PATH, PRICES_SCRIPT_PATH].sort())
  })

  it('declares both nodes in its one manifest as a site that offers two network nodes would', async () => {
    const resolved = await resolveVerifiedBundle(embeddedStorage(bundle), NODES_ORIGIN)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.manifest.integrations).toEqual(NODES_DECLARATIONS)
    expect(BITCOIN_DECLARATION.codes).toEqual(['BTC_NET_0_1'])
    expect(PRICES_DECLARATION.codes).toEqual(['ETH_PRICE_0_1', 'BTC_PRICE_0_1'])
  })

  it('refuses the bundle when one byte of any file differs from what was pinned', async () => {
    for (const path of Object.keys(bundle.files)) expect((await resolveVerifiedBundle(embeddedStorage(changed(bundle, path)), NODES_ORIGIN)).ok, path).toBe(false)
  })

  it('refuses a bundle whose pin names another hash than its files make', async () => {
    const forged: EmbeddedBundle = { ...bundle, pin: { ...bundle.pin, bundleHash: `sha256:${'0'.repeat(64)}` } }
    expect((await resolveVerifiedBundle(embeddedStorage(forged), NODES_ORIGIN)).ok).toBe(false)
  })

  it('serves nothing from a changed file, and serves each page under the sandbox every host page gets', async () => {
    const refused = await createHostHandler({ storage: embeddedStorage(changed(bundle, BITCOIN_SCRIPT_PATH)), bundleHash: bundle.bundleHash }, NODES_ORIGIN)
    for (const path of [`/${BITCOIN_ENTRY}`, `/${PRICES_ENTRY}`, BITCOIN_SCRIPT_PATH, PRICES_SCRIPT_PATH]) expect((await refused(request(path))).status, path).toBe(404)
    const serve = await createHostHandler({ storage: embeddedStorage(bundle), bundleHash: bundle.bundleHash }, NODES_ORIGIN)
    for (const [page, script] of [[BITCOIN_ENTRY, BITCOIN_SCRIPT_PATH], [PRICES_ENTRY, PRICES_SCRIPT_PATH]] as const) {
      const served = await serve(request(`/${page}`))
      expect(served.status).toBe(200)
      expect(served.headers.get('content-security-policy')).toContain(HOST_SANDBOX)
      expect(await served.text()).toContain(script)
    }
  })

  it('lets nothing leave the session but the integration\'s own origin, and cannot be written into', async () => {
    expect(sealVerdict(`${NODES_ORIGIN}${BITCOIN_SCRIPT_PATH}`, NODES_ORIGIN)).toBe('allow')
    for (const url of ['https://example.com/', 'http://127.0.0.1:8545/', 'wss://example.com/socket', 'https://nodes.orivon.invalid.example.com/']) expect(sealVerdict(url, NODES_ORIGIN), url).toBe('cancel')
    const storage = embeddedStorage(bundle)
    await expect(storage.writeAsset(NODES_ORIGIN, BITCOIN_SCRIPT_PATH, new Uint8Array([1]))).rejects.toThrow('read-only')
    expect(await storage.readPin('https://example.com')).toBeUndefined()
    expect(await storage.listPinnedOrigins()).toEqual([NODES_ORIGIN])
  })
})

describe('the scripts the build makes from the source', () => {
  const REACHES = ['XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'RTCPeerConnection', 'WebTransport', 'SharedWorker', 'new Worker(']

  it('is a Bitcoin page script that asks for the network in one place, and a prices page script that cannot reach out at all', async () => {
    const made = await builtinNodesBundle(ROOT)
    const bitcoin = made.files[BITCOIN_SCRIPT_PATH] ?? ''
    const prices = made.files[PRICES_SCRIPT_PATH] ?? ''
    expect(bitcoin.length).toBeGreaterThan(1000)
    expect(prices.length).toBeGreaterThan(1000)
    for (const reach of REACHES) {
      expect(bitcoin.includes(reach), `the Bitcoin script names ${reach}`).toBe(false)
      expect(prices.includes(reach), `the prices script names ${reach}`).toBe(false)
    }
    // The one request the Bitcoin page makes goes out through the page's own `fetch`; the client it is handed to only calls what it was given.
    expect(bitcoin.match(/globalThis\.fetch\(/g)).toHaveLength(1)
    expect(prices.match(/\bfetch\(/g) ?? []).toHaveLength(0)
    expect((await resolveVerifiedBundle(embeddedStorage(made), NODES_ORIGIN)).ok).toBe(true)
  }, 60_000)

  it('names each node under its own declaration id for the provider that judges it, the one hash of the bundle under both', async () => {
    const made = await builtinNodesBundle(ROOT)
    const records = builtinNodesRecords(made)
    expect(records.map((record) => record.declarationId)).toEqual(['bitcoin', 'prices'])
    expect(records.map((record) => record.id)).toEqual([`integration:${made.bundleHash.slice('sha256:'.length)}#bitcoin`, `integration:${made.bundleHash.slice('sha256:'.length)}#prices`])
    expect(new Set(records.map((record) => record.bundleHash)).size).toBe(1)
    expect(records.every((record) => record.origin === NODES_ORIGIN)).toBe(true)
  }, 60_000)
})
