// test:changed reads src/main/integrations/ src/main/preinstalled/ src/standards/ scripts/build/
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { builtPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import type { IntegrationImplementation } from '../../../contracts/index.js'
import { checkNode } from '../../../main/integrations/conformance-at-install.js'
import type { ConformanceDeps } from '../../../main/integrations/conformance-at-install.js'
import type { StartedNode } from '../../../main/integrations/node-hosting.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { ETHEREUM_ENDPOINTS, GNOSIS_ENDPOINTS, TESTNET_ENDPOINTS } from '../integration/endpoints.js'
import { ETHEREUM_WASM_PATH, GNOSIS_FOLDER, GNOSIS_GLUE_PATH, GNOSIS_WASM_PATH, HELIOS_ADDRESS, HELIOS_DECLARATION, HELIOS_ENTRY, HELIOS_GUI, HELIOS_GUI_SCRIPT_PATH, HELIOS_ICON, HELIOS_ORIGIN, HELIOS_SCRIPT_PATH } from '../integration/declaration.js'
import { OFFER_INDEX, OFFER_REPORT, OFFER_VALUES } from '../../../integrations/host-offer-wire.js'
import { HELIOS_PACKET } from '../main/index.js'
import { GNOSIS_FRAME } from '../integration/light-client/clock.js'
import { logReadOfReport } from '../integration/log-read-counts.js'
import pins from '../gnosis-light-client.json'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const decoder = new TextDecoder()
const textOf = (bytes: Uint8Array | undefined): string => decoder.decode(bytes)

let built: BuiltPacket
beforeAll(async () => {
  const all = await builtPackets(ROOT, { packets: [HELIOS_PACKET], sites: [] })
  expect(all).toHaveLength(1)
  built = all[0] as BuiltPacket
}, 240_000)

describe('the files of the Helios packet, made from the package folder', () => {
  it('lists the site `helios.orivon.eth` for its one declaration, published by the account that controls the names under orivon.eth, and is named by its folder', () => {
    expect(HELIOS_PACKET).toEqual({ name: 'helios', address: 'helios.orivon.eth', ids: ['helios'], publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' } })
    expect(HELIOS_ADDRESS).toBe('helios.orivon.eth')
    expect(HELIOS_ORIGIN).toBe('https://helios.orivon.eth')
    expect(built.store).toBe('helios')
    expect(built.site).toMatchObject({ address: 'helios.orivon.eth', folder: 'helios', ids: ['helios'] })
  })

  it('holds the hidden page, its script, the package\'s own page with its script, its mark and the manifest, and nothing else', () => {
    expect([...built.files.keys()].sort()).toEqual([`/${HELIOS_ENTRY}`, HELIOS_SCRIPT_PATH, `/${HELIOS_GUI}`, HELIOS_GUI_SCRIPT_PATH, `/${HELIOS_ICON}`, ETHEREUM_WASM_PATH, GNOSIS_GLUE_PATH, GNOSIS_WASM_PATH, MANIFEST_PATH].sort())
    expect(textOf(built.files.get(`/${HELIOS_ENTRY}`))).toContain(`<script src="${HELIOS_SCRIPT_PATH}"></script>`)
    expect(textOf(built.files.get(`/${HELIOS_GUI}`))).toContain('Ethereum servers')
    expect(textOf(built.files.get(`/${HELIOS_GUI}`))).toContain(`<script src="${HELIOS_GUI_SCRIPT_PATH}"></script>`)
  })

  it('declares the package `orivon.helios` and the one network node, hosted as a page, with the three codes and the patterns it reaches', () => {
    const manifest = JSON.parse(textOf(built.files.get(MANIFEST_PATH))) as Record<string, unknown>
    expect(manifest).toMatchObject({ orivonApiVersion: 0, id: 'orivon.helios', name: 'Helios', entry: HELIOS_ENTRY, capabilities: {}, package: { gui: HELIOS_GUI } })
    expect(manifest['integrations']).toEqual([JSON.parse(JSON.stringify(HELIOS_DECLARATION))])
    expect(HELIOS_DECLARATION.codes).toEqual(['ETH_NET_0_1', 'SEPOLIA_NET_0_1', 'HOODI_NET_0_1', 'GNOSIS_NET_0_1'])
    const { net } = HELIOS_DECLARATION.capabilities as { net: { https: { connect: string[] }, tcp: { connect: string[] } } }
    expect(net.tcp).toEqual({ connect: ['localhost:*'] })
    const [any, own, ...shipped] = net.https.connect
    expect([any, own]).toEqual(['*:443', 'localhost:*'])
    // Each server Orivon ships is written out, so that a system's proxy may be given its name, and nothing besides.
    const servers = [ETHEREUM_ENDPOINTS, TESTNET_ENDPOINTS, GNOSIS_ENDPOINTS].flatMap((one) => JSON.stringify(one).match(/https:\/\/[^"]+/g) ?? [])
    expect(servers.length).toBeGreaterThan(15)
    expect([...shipped].sort()).toEqual([...new Set(servers.map((server) => `${new URL(server).hostname}:443`))].sort())
  })
})

describe('the scripts the build makes from the source', () => {
  const REACHES = ['XMLHttpRequest', 'EventSource', 'sendBeacon', 'importScripts', 'RTCPeerConnection', 'WebTransport', 'SharedWorker', 'new Worker(']

  it('is a page script with nothing of Node or Electron in it and no way out but the page\'s own fetch', () => {
    const script = textOf(built.files.get(HELIOS_SCRIPT_PATH))
    expect(script.length).toBeGreaterThan(100_000)
    expect(script).not.toMatch(/\brequire\(\s*["']/)
    // The one reader of Node's modules in the client's code is the pinned-file reader of Gnosis Chain's loader (`pinned-file.ts`), which takes them when a file is read and never at load; a page never reads one.
    const nodeModules = script.match(/.{0,30}["']node:[a-z/]+["']/g) ?? []
    expect(nodeModules.filter((use) => !use.includes('process.getBuiltinModule('))).toEqual([])
    expect(script).not.toMatch(/\bimport\s*(?:\(\s*)?["']node:/)
    expect(script).not.toMatch(/["']electron["']/)
    for (const reach of REACHES) expect(script.includes(reach), `the script names ${reach}`).toBe(false)
  })

  it('has the package\'s page script reach nothing at all, and import nothing of Node or Electron', () => {
    const script = textOf(built.files.get(HELIOS_GUI_SCRIPT_PATH))
    expect(script).not.toMatch(/\brequire\(\s*["']/)
    expect(script).not.toMatch(/["']node:[a-z/]+["']/)
    expect(script).not.toMatch(/["']electron["']/)
    for (const reach of [...REACHES, 'fetch(', 'WebSocket']) expect(script.includes(reach), `the script names ${reach}`).toBe(false)
  })
})

/** What the browser's offline host gives a page: the members a node's page uses (`refusal`, `limit` and `unavailable` make the errors the browser reads by their codes), a storage that holds nothing and a `fetch` of no network at all. */
function providedBy (script: string): Map<string, IntegrationImplementation> {
  const provided = new Map<string, IntegrationImplementation>()
  const orivonIntegration = {
    version: 0,
    provide: (code: string, implementation: IntegrationImplementation) => { provided.set(code, implementation) },
    refusal: (reason: string) => Object.assign(new Error(reason), { code: 'invalid' }),
    limit: (reason: string) => Object.assign(new Error(reason), { code: 'limit' }),
    unavailable: (words: unknown) => Object.assign(new Error(typeof words === 'string' ? words : ''), { code: 'unavailable' })
  }
  const window = { orivonIntegration, localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, addEventListener: () => undefined }
  new Function('window', script)(window)
  return provided
}

describe('the install\'s tests of the node, run in a host that has no network and no server', () => {
  const network = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => { throw new TypeError('this host has no network') })
  afterEach(() => { vi.unstubAllGlobals(); network.mockClear() })

  const registry = createStandardRegistry(OFFICIAL_MODULES).asView()
  const nodeHost = (): StartedNode => {
    const provided = providedBy(textOf(built.files.get(HELIOS_SCRIPT_PATH)))
    return {
      ok: true,
      invokeFor: (code) => async (fn, args) => {
        // The browser's own check of a call's arguments comes before the page, as it does in the host's channel.
        const call = registry.checkCall(code, fn, args)
        if (!call.ok) throw Object.assign(new Error(call.reason), { code: 'invalid' })
        const run = (provided.get(code) as Record<string, unknown> | undefined)?.[fn]
        if (typeof run !== 'function') throw Object.assign(new Error(`the page provides no ${code} ${fn}`), { code: 'unavailable' })
        const context = { depth: 1, deadlineAt: Date.now() + 30_000, signal: new AbortController().signal, use: () => { throw new Error('this call may use no code') }, progress: () => {}, prove: () => {} }
        try {
          return await (run as (...given: unknown[]) => Promise<unknown>)(context, ...args)
        } catch (error) {
          throw Object.assign(error as Error, { code: (error as { code?: string }).code ?? 'unavailable' })
        }
      },
      end: async () => undefined
    }
  }
  const depsOf = (): ConformanceDeps => ({ files: { origin: HELIOS_ORIGIN, read: async () => undefined }, registry, startNode: async () => nodeHost() })

  it('passes every vector of its codes that does not need a server, skips the ones that do, and asks the network for nothing', async () => {
    vi.stubGlobal('fetch', network)
    const result = await checkNode(HELIOS_DECLARATION, depsOf())
    expect(result).toMatchObject({ report: { failed: [] } })
    expect((result as { report: { ran: number } }).report.ran).toBeGreaterThan(0)
    // The requests the page makes are to the host's own door (the earlier settings offered, the choices the browser holds, and the report of how a read of logs ended), which answers nothing in an install's check; the network is asked for nothing.
    expect(network.mock.calls.map(([input]) => String(input)).filter((input) => input !== OFFER_INDEX && input !== OFFER_VALUES && input !== OFFER_REPORT)).toEqual([])
    // What the page tells that door is the report of a read that ended, which the package's main side takes, and nothing else.
    for (const [, init] of network.mock.calls.filter(([input]) => String(input) === OFFER_REPORT)) {
      const body = JSON.parse(String(init?.body)) as { report: Record<string, string> }
      expect(Object.keys(body)).toEqual(['report'])
      expect(logReadOfReport(body.report)).toBeDefined()
      expect(Object.keys(body.report)).toHaveLength(2)
    }
  }, 120_000)
})

describe('Gnosis Chain\'s light client in the packet', () => {
  it('serves its glue from the folder the clock lend tells its reads of the time by', () => {
    expect(GNOSIS_FOLDER).toBe(`/${GNOSIS_FRAME}`)
    expect([GNOSIS_GLUE_PATH, GNOSIS_WASM_PATH]).toEqual([`${GNOSIS_FOLDER}/index.js`, `${GNOSIS_FOLDER}/index_bg.wasm`])
  })

  it('carries the two files as the build fetched them, listed in the manifest, and they are the ones the build pins', () => {
    const manifest = JSON.parse(textOf(built.files.get(MANIFEST_PATH))) as { assets: string[] }
    for (const [path, name] of [[GNOSIS_GLUE_PATH, 'index.js'], [GNOSIS_WASM_PATH, 'index_bg.wasm']] as const) {
      const held = built.files.get(path)
      expect(held, path).toBeDefined()
      expect(manifest.assets).toContain(path.slice(1))
      const pinned = pins.files.find((file) => file.name === name)
      expect(held?.byteLength).toBe(pinned?.bytes)
      expect(createHash('sha256').update(held as Uint8Array).digest('hex')).toBe(pinned?.sha256)
      expect(Buffer.from(held as Uint8Array).equals(readFileSync(join(ROOT, 'resources/gnosis-light-client', name)))).toBe(true)
    }
  })

  it("carries Ethereum's WebAssembly as the installed package ships it, listed in the manifest", () => {
    const held = built.files.get(ETHEREUM_WASM_PATH) as Uint8Array
    expect((JSON.parse(textOf(built.files.get(MANIFEST_PATH))) as { assets: string[] }).assets).toContain(ETHEREUM_WASM_PATH.slice(1))
    expect(Buffer.from(held).equals(readFileSync(join(ROOT, 'node_modules/@a16z/helios/pkg/index_bg.wasm')))).toBe(true)
  })

  it('answers the code from the one declaration that answers Ethereum\'s', () => {
    expect(HELIOS_DECLARATION.codes).toEqual(expect.arrayContaining(['ETH_NET_0_1', 'GNOSIS_NET_0_1']))
  })
})
