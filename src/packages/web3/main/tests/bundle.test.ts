import { beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { RECORDED, pieceBytes, pieceHash as heldHash } from '../../client/ethstorage/tests/recorded-pieces.js'
import { builtinWeb3Bundle, checkWeb3Script } from '../../../../../scripts/build/bundles/builtin-web3-bundle.js'
import { WEB3_DECLARATION, WEB3_ETHSTORAGE_WORKER_PATH, WEB3_ORIGIN, WEB3_SCRIPT_PATH } from '../../integration/declaration.js'
import { MANIFEST_PATH } from '../../../../broker/policy/canonical-path.js'
import { resolveVerifiedBundle } from '../../../../loader/serve/serve.js'
import { HOST_SANDBOX, createHostHandler, sealVerdict } from '../../../../main/integration-host/host-handler.js'
import type { EmbeddedBundle } from '../../../../main/shipped-bundle/assemble.js'
import { embeddedStorage } from '../../../../main/shipped-bundle/storage.js'
import { assembleWeb3 } from '../assemble.js'

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))
const request = (path: string): Request => new Request(`${WEB3_ORIGIN}${path}`)
const SCRIPTS = { host: 'console.log("host")', ethstorageWorker: 'console.log("worker")' }
const changed = (bundle: EmbeddedBundle, path: string): EmbeddedBundle => ({ ...bundle, files: { ...bundle.files, [path]: `${bundle.files[path] ?? ''} ` } })

describe('the files of the built-in web3:// integration, pinned when the browser is built', () => {
  let bundle: EmbeddedBundle
  beforeAll(async () => { bundle = await assembleWeb3(SCRIPTS) })

  it('puts the same files under the same hash every time they are made', async () => {
    const again = await assembleWeb3(SCRIPTS)
    expect(again.bundleHash).toBe(bundle.bundleHash)
    expect(again.pin).toEqual(bundle.pin)
  })

  it('pins every file it carries, the manifest included, at the origin no site can hold', () => {
    expect(bundle.origin).toBe(WEB3_ORIGIN)
    expect(bundle.pin.origin).toBe(WEB3_ORIGIN)
    expect(bundle.pin.bundleHash).toBe(bundle.bundleHash)
    expect(bundle.pin.assets.map((asset) => asset.path).sort()).toEqual(Object.keys(bundle.files).sort())
    expect(Object.keys(bundle.files).sort()).toEqual(['/index.html', MANIFEST_PATH, WEB3_SCRIPT_PATH, WEB3_ETHSTORAGE_WORKER_PATH].sort())
  })

  it('declares the protocol in its manifest as a site that offers a protocol would', async () => {
    const resolved = await resolveVerifiedBundle(embeddedStorage(bundle), WEB3_ORIGIN)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.manifest.integrations).toEqual([WEB3_DECLARATION])
    expect(WEB3_DECLARATION.schemes).toEqual(['web3'])
    expect(WEB3_DECLARATION.uses?.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY', 'NAMES_0_2_READONLY'])
  })

  it('refuses the bundle when one byte of any file differs from what was pinned', async () => {
    for (const path of Object.keys(bundle.files)) expect((await resolveVerifiedBundle(embeddedStorage(changed(bundle, path)), WEB3_ORIGIN)).ok, path).toBe(false)
  })

  it('refuses a bundle whose pin names another hash than its files make', async () => {
    const forged: EmbeddedBundle = { ...bundle, pin: { ...bundle.pin, bundleHash: `sha256:${'0'.repeat(64)}` } }
    expect((await resolveVerifiedBundle(embeddedStorage(forged), WEB3_ORIGIN)).ok).toBe(false)
  })

  it('serves nothing from a changed file, and serves the pinned files under the sandbox every host page gets', async () => {
    const refused = await createHostHandler({ storage: embeddedStorage(changed(bundle, WEB3_SCRIPT_PATH)), bundleHash: bundle.bundleHash }, WEB3_ORIGIN)
    for (const path of ['/index.html', WEB3_SCRIPT_PATH, WEB3_ETHSTORAGE_WORKER_PATH]) expect((await refused(request(path))).status, path).toBe(404)
    const serve = await createHostHandler({ storage: embeddedStorage(bundle), bundleHash: bundle.bundleHash }, WEB3_ORIGIN)
    const page = await serve(request('/index.html'))
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toContain(HOST_SANDBOX)
    expect(await page.text()).toContain(WEB3_SCRIPT_PATH)
  })

  it('lets nothing leave the session but the integration\'s own origin, and cannot be written into', async () => {
    expect(sealVerdict(`${WEB3_ORIGIN}/host.js`, WEB3_ORIGIN)).toBe('allow')
    for (const url of ['https://example.com/', 'http://127.0.0.1:8545/', 'wss://example.com/socket', 'https://web3.orivon.invalid.example.com/']) expect(sealVerdict(url, WEB3_ORIGIN), url).toBe('cancel')
    const storage = embeddedStorage(bundle)
    await expect(storage.writeAsset(WEB3_ORIGIN, '/host.js', new Uint8Array([1]))).rejects.toThrow('read-only')
    expect(await storage.readPin('https://example.com')).toBeUndefined()
    expect(await storage.listPinnedOrigins()).toEqual([WEB3_ORIGIN])
  })
})

describe('the scripts the build makes from the source', () => {
  const REACHES = ['XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'RTCPeerConnection', 'WebTransport', 'SharedWorker']

  it('is a page script that asks for the network in one place and starts one worker, and answers the vectors of the scheme file before it is pinned', async () => {
    const made = await builtinWeb3Bundle(ROOT)
    const source = made.files[WEB3_SCRIPT_PATH] ?? ''
    expect(source.length).toBeGreaterThan(1000)
    for (const reach of REACHES) expect(source.includes(reach), `the script names ${reach}`).toBe(false)
    expect(source.match(/new Worker\(/g)).toHaveLength(1)
    expect(source.match(/(?<![.\w$])fetch\(/g)).toHaveLength(1)
    expect(source).toContain(JSON.stringify(WEB3_ETHSTORAGE_WORKER_PATH))
    expect(source).not.toContain('trusted')
    await checkWeb3Script(source)
    expect((await resolveVerifiedBundle(embeddedStorage(made), WEB3_ORIGIN)).ok).toBe(true)
  }, 60_000)

  it('is a worker that carries the KZG library and the trusted setup, can reach nothing at all, and answers a piece with the hash Ethereum holds for it', async () => {
    const worker = (await builtinWeb3Bundle(ROOT)).files[WEB3_ETHSTORAGE_WORKER_PATH] ?? ''
    expect(worker.length).toBeGreaterThan(100_000)
    for (const reach of [...REACHES, 'fetch(', 'new Worker(']) expect(worker.includes(reach), `the worker names ${reach}`).toBe(false)
    const posted: unknown[] = []
    // The scope of a worker as a browser makes it: this realm's byte arrays (so the piece posted in is one to the script) and its text codecs.
    const scope: Record<string, unknown> = { postMessage: (message: unknown) => { posted.push(message) }, Uint8Array, TextEncoder, TextDecoder }
    scope['self'] = scope
    runInNewContext(worker, scope, { timeout: 30_000 })
    const piece = RECORDED['index.html']
    ;(scope['onmessage'] as (event: { data: unknown }) => void)({ data: { id: 3, piece: pieceBytes(piece) } })
    const [answer] = posted as [{ id: number, hash: Uint8Array }]
    expect(answer.id).toBe(3)
    expect(Buffer.from(answer.hash.subarray(0, 24))).toEqual(Buffer.from(heldHash(piece)))
  }, 90_000)

  it('is refused by the build when what the page answers is not what the scheme file says', async () => {
    const wrong = 'window.orivonIntegration.provide("PROTOCOL_0_1", { canonical: async () => ({ name: "x", refusal: null }), mount: async () => ({ mountId: "1", identity: "x", problem: null, detail: null }), read: async () => ({}) })'
    await expect(checkWeb3Script(wrong)).rejects.toThrow('fails its scheme file')
    await expect(checkWeb3Script('console.log("nothing is provided")')).rejects.toThrow('provides no PROTOCOL_0_1')
  })
})
