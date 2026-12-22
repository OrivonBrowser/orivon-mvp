// test:changed reads src/main/integrations/ src/main/preinstalled/ src/standards/ scripts/build/
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { assemblePacket, builtPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import type { IntegrationImplementation } from '../../../contracts/index.js'
import { checkNode } from '../../../main/integrations/conformance-at-install.js'
import type { ConformanceDeps } from '../../../main/integrations/conformance-at-install.js'
import { vetIcon, digestOf, ownMarkWords } from '../../../main/integrations/icon-vetting.js'
import { createInstalledIcons } from '../../../main/integrations/installed-icons.js'
import type { FetchedBundle, IntegrationBundles } from '../../../main/integrations/integration-bundles.js'
import type { StartedNode } from '../../../main/integrations/node-hosting.js'
import { ORIGIN as RIG_ORIGIN } from '../../../main/integrations/tests/install-rig.js'
import { builtIn, installed, seeded } from '../../../main/integrations/tests/support.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import {
  SWAP_DECLARATION, SWAP_ENTRY, SWAP_SCRIPT_PATH, THORCHAIN_ADDRESS, THORCHAIN_APP_ID, THORCHAIN_APP_NAME, THORCHAIN_ORIGIN, THORCHAIN_SUMMARY, THORNODE_CODE, THORNODE_DECLARATION, THORNODE_ENTRY, THORNODE_ICON, THORNODE_ROW_ID, THORNODE_SCRIPT_PATH
} from '../integration/declaration.js'
import { THORCHAIN_PACKET } from '../main/index.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const decoder = new TextDecoder()
const textOf = (bytes: Uint8Array | undefined): string => decoder.decode(bytes)

let built: BuiltPacket
beforeAll(async () => {
  const all = await builtPackets(ROOT, { packets: [THORCHAIN_PACKET], sites: [] })
  expect(all).toHaveLength(1)
  built = all[0] as BuiltPacket
}, 120_000)

describe('the files of the THORChain packet, made from the package folder', () => {
  it('lists the site `thorchain.orivon.eth` for the THORNode declaration, published by the account that controls the names under orivon.eth, and is named by its folder', () => {
    expect(THORCHAIN_PACKET).toEqual({ name: 'thorchain', address: 'thorchain.orivon.eth', ids: ['thornode', 'swap'], later: ['swap'], carries: [expect.objectContaining({ payment: 'builtin:thorchain', executor: 'thorchain' })], publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' } })
    expect(THORCHAIN_ADDRESS).toBe('thorchain.orivon.eth')
    expect(THORCHAIN_ORIGIN).toBe('https://thorchain.orivon.eth')
    expect(THORNODE_ROW_ID).toBe('https://thorchain.orivon.eth#thornode')
    expect(built.store).toBe('thorchain')
    expect(built.site).toMatchObject({ address: 'thorchain.orivon.eth', folder: 'thorchain', ids: ['thornode', 'swap'] })
  })

  it('holds the two hidden pages, their scripts, the picture and the manifest, and nothing else', () => {
    expect([...built.files.keys()].sort()).toEqual(['/thorchain.png', '/swap.html', '/swap.js', '/thornode.html', '/thornode.js', MANIFEST_PATH].sort())
    expect(textOf(built.files.get(`/${THORNODE_ENTRY}`))).toContain(`<script src="${THORNODE_SCRIPT_PATH}"></script>`)
    expect(textOf(built.files.get(`/${SWAP_ENTRY}`))).toContain(`<script src="${SWAP_SCRIPT_PATH}"></script>`)
  })

  it('declares the package `orivon.thorchain` with the title and line of its card, the node as it has always been declared, with its picture, and the swap', () => {
    const manifest = JSON.parse(textOf(built.files.get(MANIFEST_PATH))) as Record<string, unknown>
    expect(manifest).toMatchObject({
      orivonApiVersion: 0,
      id: 'orivon.thorchain',
      name: 'THORChain',
      entry: THORNODE_ENTRY,
      capabilities: {},
      package: { summary: 'Swaps through THORChain, with the nodes it reads quotes, vaults and deposits from.', picture: THORNODE_ICON }
    })
    expect([THORCHAIN_APP_ID, THORCHAIN_APP_NAME, THORCHAIN_SUMMARY]).toEqual(['orivon.thorchain', 'THORChain', 'Swaps through THORChain, with the nodes it reads quotes, vaults and deposits from.'])
    expect(manifest['assets']).toEqual(expect.arrayContaining(['thornode.js', THORNODE_ICON]))
    expect(manifest['assets']).not.toContain(THORNODE_ENTRY)
    expect(manifest['integrations']).toEqual(JSON.parse(JSON.stringify([THORNODE_DECLARATION, SWAP_DECLARATION])))
    expect(manifest['integrations']).toEqual([
      {
        type: 'network-node', id: 'thornode', name: 'THORNode (Nine Realms, Liquify)', hosting: 'page', entry: 'thornode.html', icon: 'thorchain.png', codes: ['THORNODE_NET_0_1'],
        capabilities: { net: { https: { connect: ['thornode.ninerealms.com:443', 'gateway.liquify.com:443'] } } }
      },
      {
        type: 'payment', id: 'swap', name: 'THORChain', hosting: 'page', entry: 'swap.html', icon: 'thorchain.png', legs: ['swap:BTC>ETH', 'swap:BTC>USDC', 'swap:ETH>BTC', 'swap:USDC>BTC'],
        uses: [expect.objectContaining({ code: 'THORNODE_NET_0_1' }), expect.objectContaining({ code: 'ETH_NET_0_1_READONLY' }), expect.objectContaining({ code: 'BTC_NET_0_1_READONLY' })]
      }
    ])
  })

  it('puts the same files under the same hash every time they are made, and carries the picture as it is on disk', async () => {
    const script = { [THORNODE_SCRIPT_PATH]: textOf(built.files.get(THORNODE_SCRIPT_PATH)), [SWAP_SCRIPT_PATH]: textOf(built.files.get(SWAP_SCRIPT_PATH)) }
    const { packet } = await import('../packet.js')
    const again = await assemblePacket(THORCHAIN_PACKET, packet, script)
    expect(again.site.bundleHash).toBe(built.site.bundleHash)
    expect(new Uint8Array(readFileSync(new URL('../icon.png', import.meta.url)))).toEqual(built.files.get(`/${THORNODE_ICON}`))
  })
})

describe('the picture the packet carries', () => {
  const bytes = (): Uint8Array => built.files.get(`/${THORNODE_ICON}`) as Uint8Array
  const mark = new Uint8Array(readFileSync(new URL('../icon.png', import.meta.url)))
  const NAME = 'orivon.thorchain'
  const bundles: Pick<IntegrationBundles, 'pinnedHash' | 'readFile' | 'readFetched'> = {
    pinnedHash: async () => 'tree-1',
    readFile: async (_origin, _path, max) => max !== undefined && bytes().byteLength > max ? undefined : bytes(),
    readFetched: async (_bundle, _path, max) => max !== undefined && bytes().byteLength > max ? undefined : bytes()
  }
  const entries = (): ReturnType<typeof seeded> => seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), installed(THORNODE_DECLARATION, THORNODE_CODE, THORCHAIN_ORIGIN))
  const names = (held: Record<string, string>) => ({
    of: (origin: string) => held[origin] === undefined ? undefined : { origin, name: held[origin] as string, title: 'THORChain' },
    paired: (name: string, origin: string) => name === NAME && origin === THORCHAIN_ORIGIN
  })

  it('is a picture the browser draws as it draws any icon, by its content', () => {
    expect(vetIcon(bytes()).ok).toBe(true)
  })

  it('is drawn beside the node because the build\'s list of packets pairs the name with the site', async () => {
    expect(bytes()).toEqual(mark)
    const url = `data:image/png;base64,${Buffer.from(mark).toString('base64')}`
    const paired = createInstalledIcons(bundles, names({ [THORCHAIN_ORIGIN]: NAME }))
    expect([...(await paired.urlsFor(entries())).values()]).toEqual([url])
    expect(await paired.picturesFor([{ origin: THORCHAIN_ORIGIN, title: 'THORChain', path: THORNODE_ICON }], entries())).toEqual(new Map([[THORCHAIN_ORIGIN, url]]))
    expect(await paired.fromFetched({} as FetchedBundle, THORNODE_DECLARATION, entries(), { origin: THORCHAIN_ORIGIN, name: NAME })).toBe(url)
  })

  it('is refused beside the same name from any other origin: the file is a shipped package\'s mark, and an added copy is vetted as ever', async () => {
    const other = installed(THORNODE_DECLARATION, THORNODE_CODE, RIG_ORIGIN)
    const look = { names: ['THORChain'], marks: [digestOf(mark)], words: ownMarkWords('THORChain', [THORNODE_ICON]) }
    expect(look.words).toEqual(['thorchain'])
    const icons = createInstalledIcons(bundles, names({ [RIG_ORIGIN]: NAME }), async () => look)
    expect((await icons.urlsFor(seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), other))).size).toBe(0)
    expect(await icons.fromFetched({} as FetchedBundle, THORNODE_DECLARATION, entries(), { origin: RIG_ORIGIN, name: NAME })).toBeUndefined()
  })
})

const REACHES_ALL = ['XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'RTCPeerConnection', 'WebTransport', 'SharedWorker', 'new Worker(']

describe('the script the build makes from the source', () => {
  it('gives the swap no way to the network at all', () => {
    const script = textOf(built.files.get(SWAP_SCRIPT_PATH))
    expect(script.length).toBeGreaterThan(1000)
    for (const reach of [...REACHES_ALL, 'globalThis.fetch(']) expect(script.includes(reach), `the swap script names ${reach}`).toBe(false)
  })
})

describe('the node\'s script', () => {
  const REACHES = REACHES_ALL

  it('is a page script that asks for the network in one place', () => {
    const script = textOf(built.files.get(THORNODE_SCRIPT_PATH))
    expect(script.length).toBeGreaterThan(1000)
    for (const reach of REACHES) expect(script.includes(reach), `the THORChain script names ${reach}`).toBe(false)
    // The one request the page makes goes out through its own `fetch`; the clients it is handed to only call what they were given.
    expect(script.match(/globalThis\.fetch\(/g)).toHaveLength(1)
  })
})

/** What the browser's offline host gives a page: the members a node's page uses, and a `fetch` of no network at all. */
function providedBy (script: string): Map<string, IntegrationImplementation> {
  const provided = new Map<string, IntegrationImplementation>()
  const orivonIntegration = {
    version: 0,
    provide: (code: string, implementation: IntegrationImplementation) => { provided.set(code, implementation) },
    refusal: (reason: string) => Object.assign(new Error(reason), { code: 'invalid' }),
    condition: () => {}
  }
  new Function('window', script)({ orivonIntegration })
  return provided
}

describe('the install\'s tests of the node, run in a host that has no network and no server', () => {
  const network = vi.fn(async () => { throw new TypeError('this host has no network') })
  afterEach(() => { vi.unstubAllGlobals(); network.mockClear() })

  const registry = createStandardRegistry(OFFICIAL_MODULES).asView()
  const nodeHost = (): StartedNode => {
    const provided = providedBy(textOf(built.files.get(THORNODE_SCRIPT_PATH)))
    return {
      ok: true,
      invokeFor: (code) => async (fn, args) => {
        // The browser's own check of a call's arguments comes before the page, as it does in the host's channel.
        const call = registry.checkCall(code, fn, args)
        if (!call.ok) throw Object.assign(new Error(call.reason), { code: 'invalid' })
        const run = (provided.get(code) as Record<string, unknown> | undefined)?.[fn]
        if (typeof run !== 'function') throw Object.assign(new Error(`the page provides no ${code} ${fn}`), { code: 'unavailable' })
        const context = { depth: 1, deadlineAt: Date.now() + 30_000, signal: new AbortController().signal, use: () => { throw new Error('this call may use no code') }, progress: () => {}, prove: () => {} }
        return await (run as (...given: unknown[]) => Promise<unknown>)(context, ...args)
      },
      end: async () => undefined
    }
  }
  const depsOf = (): ConformanceDeps => ({ files: { origin: THORCHAIN_ORIGIN, read: async () => undefined }, registry, startNode: async () => nodeHost() })

  it('passes the vectors of THORNODE_NET_0_1 that do not need a server, and skips the one that does, as it skips it for any node', async () => {
    vi.stubGlobal('fetch', network)
    expect(await checkNode(THORNODE_DECLARATION, depsOf())).toEqual({ report: { passed: 4, answered: 0, ran: 4, skipped: 1, failed: [] } })
    expect(network).not.toHaveBeenCalled()
  })
})
