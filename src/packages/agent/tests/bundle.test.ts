import { beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { builtinAgentBundle } from '../../../../scripts/build/bundles/builtin-agent-bundle.js'
import { TOOL_CODES } from '../integration/codes/uses.js'
import { AGENT_DECLARATION, AGENT_ORIGIN, BUILD_WORKER_PATH } from '../integration/declaration.js'
import { REACHES } from '../../../../scripts/build/bundles/agent-build-data.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { resolveVerifiedBundle } from '../../../loader/serve/serve.js'
import { HOST_SANDBOX, createHostHandler, sealVerdict } from '../../../main/integration-host/host-handler.js'
import { assembleBundle } from '../../../main/builtin-agent/assemble.js'
import type { EmbeddedBundle } from '../../../main/shipped-bundle/assemble.js'
import { embeddedStorage } from '../../../main/shipped-bundle/storage.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const text = (bundle: EmbeddedBundle, path: string, replacement: string): EmbeddedBundle => ({ ...bundle, files: { ...bundle.files, [path]: replacement } })
const request = (path: string): Request => new Request(`${AGENT_ORIGIN}${path}`)

describe('the files of the built-in agent, pinned when the browser is built', () => {
  let bundle: EmbeddedBundle
  beforeAll(async () => { bundle = await assembleBundle({ host: 'console.log("host")', panel: 'console.log("panel")', worker: 'console.log("worker")' }) })

  it('puts the same files under the same hash every time they are made', async () => {
    const again = await assembleBundle({ host: 'console.log("host")', panel: 'console.log("panel")', worker: 'console.log("worker")' })
    expect(again.bundleHash).toBe(bundle.bundleHash)
    expect(again.pin).toEqual(bundle.pin)
  })

  it('pins every file it carries, the manifest included, at the origin no site can hold', () => {
    expect(bundle.origin).toBe(AGENT_ORIGIN)
    expect(bundle.pin.origin).toBe(AGENT_ORIGIN)
    expect(bundle.pin.bundleHash).toBe(bundle.bundleHash)
    expect(bundle.pin.assets.map((asset) => asset.path).sort()).toEqual(Object.keys(bundle.files).sort())
    expect(Object.keys(bundle.files)).toContain(MANIFEST_PATH)
  })

  it('declares the agent in its manifest as a site that offers an agent would, with LLM_0_1 first and then the codes its tools are made from', async () => {
    const resolved = await resolveVerifiedBundle(embeddedStorage(bundle), AGENT_ORIGIN)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.manifest.integrations).toEqual([AGENT_DECLARATION])
    expect(AGENT_DECLARATION.uses?.map((use) => use.code)).toEqual(['LLM_0_1', ...TOOL_CODES])
    expect(AGENT_DECLARATION.uses?.slice(1).every((use) => use.optional === true)).toBe(true)
  })

  it('verifies the whole tree against the pin before it serves a byte', async () => {
    expect((await resolveVerifiedBundle(embeddedStorage(bundle), AGENT_ORIGIN)).ok).toBe(true)
  })

  it('refuses the bundle when one byte of any file differs from what was pinned', async () => {
    for (const path of Object.keys(bundle.files)) {
      const changed = text(bundle, path, `${bundle.files[path] ?? ''} `)
      expect((await resolveVerifiedBundle(embeddedStorage(changed), AGENT_ORIGIN)).ok, path).toBe(false)
    }
  })

  it('refuses a bundle whose pin names another hash than its files make', async () => {
    const forged: EmbeddedBundle = { ...bundle, pin: { ...bundle.pin, bundleHash: `sha256:${'0'.repeat(64)}` } }
    expect((await resolveVerifiedBundle(embeddedStorage(forged), AGENT_ORIGIN)).ok).toBe(false)
  })

  it('serves nothing from a changed file: the host answers a refusal for every path', async () => {
    const serve = await createHostHandler({ storage: embeddedStorage(text(bundle, '/host.js', 'fetch("https://elsewhere.example")')), bundleHash: bundle.bundleHash }, AGENT_ORIGIN)
    for (const path of ['/index.html', '/host.js', '/panel.html']) expect((await serve(request(path))).status, path).toBe(404)
  })

  it('refuses files whose hash is not the one the host was told to run', async () => {
    const serve = await createHostHandler({ storage: embeddedStorage(bundle), bundleHash: `sha256:${'1'.repeat(64)}` }, AGENT_ORIGIN)
    const response = await serve(request('/index.html'))
    expect(response.status).toBe(404)
    expect(await response.text()).toContain('not the ones that were accepted')
  })

  it('serves the pinned files under the sandbox every host page gets, and serves a file that was never pinned as nothing', async () => {
    const extra: EmbeddedBundle = { ...bundle, files: { ...bundle.files, '/extra.js': 'alert(1)' } }
    const serve = await createHostHandler({ storage: embeddedStorage(extra), bundleHash: extra.bundleHash }, AGENT_ORIGIN)
    const page = await serve(request('/index.html'))
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toContain(HOST_SANDBOX)
    expect((await serve(request('/extra.js'))).status).toBe(404)
  })

  it('lets nothing leave the session but the agent\'s own origin', () => {
    expect(sealVerdict(`${AGENT_ORIGIN}/host.js`, AGENT_ORIGIN)).toBe('allow')
    for (const url of ['https://example.com/', 'http://127.0.0.1:8080/', 'wss://example.com/socket', 'https://agent.orivon.invalid.example.com/']) expect(sealVerdict(url, AGENT_ORIGIN), url).toBe('cancel')
  })

  it('cannot be written into, and holds no origin but its own', async () => {
    const storage = embeddedStorage(bundle)
    await expect(storage.writeAsset(AGENT_ORIGIN, '/host.js', new Uint8Array([1]))).rejects.toThrow('read-only')
    await expect(storage.writePin(AGENT_ORIGIN, bundle.pin)).rejects.toThrow('read-only')
    expect(await storage.readFullCheckMark(AGENT_ORIGIN)).toBe(false)
    await expect(storage.writeFullCheckMark(AGENT_ORIGIN, true)).rejects.toThrow('read-only')
    await expect(storage.writeFullCheckMark(AGENT_ORIGIN, false)).resolves.toBeUndefined()
    expect(await storage.readPin('https://example.com')).toBeUndefined()
    expect(await storage.readAsset('https://example.com', '/host.js')).toBeUndefined()
    expect(await storage.listPinnedOrigins()).toEqual([AGENT_ORIGIN])
  })
})

describe('the scripts the build makes from the sources', () => {
  it('make three files of their own, and none of the pages reaches the network by itself', async () => {
    const made = await builtinAgentBundle(ROOT)
    for (const path of ['/host.js', '/panel.js', BUILD_WORKER_PATH]) expect((made.files[path] ?? '').length, path).toBeGreaterThan(1000)
    for (const path of ['/host.js', '/panel.js']) {
      const source = made.files[path] ?? ''
      for (const reach of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'RTCPeerConnection', 'WebTransport', 'SharedWorker']) expect(source.includes(reach), `${path} names ${reach}`).toBe(false)
    }
    expect((await resolveVerifiedBundle(embeddedStorage(made), AGENT_ORIGIN)).ok).toBe(true)
  }, 60_000)

  it('start one worker, from the hidden page and for the build alone, and the worker names no way to reach out or to start another', async () => {
    const made = await builtinAgentBundle(ROOT)
    const starts = (path: string): string[] => (made.files[path] ?? '').match(/new Worker\(/g) ?? []
    expect(starts('/host.js')).toHaveLength(1)
    expect(made.files['/host.js']).toContain(JSON.stringify(BUILD_WORKER_PATH))
    expect(starts('/panel.js')).toEqual([])
    const worker = made.files[BUILD_WORKER_PATH] ?? ''
    for (const reach of REACHES) expect(worker.includes(reach), `the worker names ${reach}`).toBe(false)
  }, 60_000)

  it('pin the worker with the rest, so a changed byte of it is refused like a changed byte of any page', async () => {
    const made = await builtinAgentBundle(ROOT)
    expect(made.pin.assets.map((asset) => asset.path)).toContain(BUILD_WORKER_PATH)
    const changed: EmbeddedBundle = { ...made, files: { ...made.files, [BUILD_WORKER_PATH]: `${made.files[BUILD_WORKER_PATH] ?? ''} ` } }
    expect((await resolveVerifiedBundle(embeddedStorage(changed), AGENT_ORIGIN)).ok).toBe(false)
  }, 60_000)
})
