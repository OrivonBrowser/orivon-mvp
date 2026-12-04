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
import { vetIcon } from '../../../main/integrations/icon-vetting.js'
import type { PageIntegration, StartedNode } from '../../../main/integrations/node-hosting.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import {
  BITCOIN_DECLARATION, BITCOIN_ENTRY, BITCOIN_ICON, BITCOIN_SCRIPT_PATH, ETH_PRICE_CODE, BTC_PRICE_CODE, NODES_ADDRESS, NODES_DECLARATIONS, NODES_ORIGIN, PRICES_DECLARATION,
  PRICES_ENTRY, PRICES_ICON, PRICES_SCRIPT_PATH
} from '../integration/declaration.js'
import { NODES_PACKET } from '../main/index.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const ICONS = new URL('../icons/', import.meta.url)
const decoder = new TextDecoder()
const textOf = (bytes: Uint8Array | undefined): string => decoder.decode(bytes)

let built: BuiltPacket
beforeAll(async () => {
  const all = await builtPackets(ROOT, { packets: [NODES_PACKET], sites: [] })
  expect(all).toHaveLength(1)
  built = all[0] as BuiltPacket
}, 120_000)

describe('the files of the nodes packet, made from the package folder', () => {
  it('lists the site `nodes.orivon.eth` for both declarations, published by the account that controls the names under orivon.eth, and is named by its folder', () => {
    expect(NODES_PACKET).toEqual({ name: 'nodes', address: 'nodes.orivon.eth', ids: ['bitcoin', 'prices'], publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' } })
    expect(NODES_ADDRESS).toBe('nodes.orivon.eth')
    expect(NODES_ORIGIN).toBe('https://nodes.orivon.eth')
    expect(built.store).toBe('nodes')
    expect(built.site).toMatchObject({ address: 'nodes.orivon.eth', folder: 'nodes', ids: ['bitcoin', 'prices'] })
  })

  it('holds the two pages, their two scripts, the two icons and the manifest, and nothing else', () => {
    expect([...built.files.keys()].sort()).toEqual(['/bitcoin.html', '/bitcoin.js', '/chainlink.svg', '/mempool.png', '/prices.html', '/prices.js', MANIFEST_PATH].sort())
    expect(textOf(built.files.get(`/${BITCOIN_ENTRY}`))).toContain(`<script src="${BITCOIN_SCRIPT_PATH}"></script>`)
    expect(textOf(built.files.get(`/${PRICES_ENTRY}`))).toContain(`<script src="${PRICES_SCRIPT_PATH}"></script>`)
  })

  it('declares the package `orivon.nodes` with the title and line of its card, and the two network nodes as they have always been declared, each with its icon', () => {
    const manifest = JSON.parse(textOf(built.files.get(MANIFEST_PATH))) as Record<string, unknown>
    expect(manifest).toMatchObject({
      orivonApiVersion: 0,
      id: 'orivon.nodes',
      name: 'Default nodes',
      entry: BITCOIN_ENTRY,
      capabilities: {},
      package: { summary: 'The nodes the browser reads Bitcoin, Chainlink prices and Gnosis Chain from.' }
    })
    expect(manifest['assets']).toEqual(expect.arrayContaining(['bitcoin.js', 'prices.html', 'prices.js', BITCOIN_ICON, PRICES_ICON]))
    expect(manifest['assets']).not.toContain(BITCOIN_ENTRY)
    expect(manifest['integrations']).toEqual(JSON.parse(JSON.stringify(NODES_DECLARATIONS)))
    expect(manifest['integrations']).toEqual([
      {
        type: 'network-node', id: 'bitcoin', name: 'mempool.space (Bitcoin)', hosting: 'page', entry: 'bitcoin.html', icon: 'mempool.png', codes: ['BTC_NET_0_1'],
        net: [
          { server: 'mempool.space:443', why: expect.stringContaining('Answers the reads of an address') as string },
          { server: 'blockstream.info:443', why: expect.stringContaining('Answers a read when mempool.space cannot') as string }
        ]
      },
      {
        type: 'network-node', id: 'prices', name: 'Chainlink prices', hosting: 'page', entry: 'prices.html', icon: 'chainlink.svg', codes: ['ETH_PRICE_0_1', 'BTC_PRICE_0_1'], net: [],
        uses: [{ code: 'ETH_NET_0_1_READONLY', why: expect.stringContaining('Reads the price feed of a coin from the Chainlink contract') as string }]
      }
    ])
  })

  it('puts the same files under the same hash every time they are made, and carries the icon files as they are on disk', async () => {
    const scripts = { [BITCOIN_SCRIPT_PATH]: textOf(built.files.get(BITCOIN_SCRIPT_PATH)), [PRICES_SCRIPT_PATH]: textOf(built.files.get(PRICES_SCRIPT_PATH)) }
    const { packet } = await import('../packet.js')
    const again = await assemblePacket(NODES_PACKET, packet, scripts)
    expect(again.site.bundleHash).toBe(built.site.bundleHash)
    expect(new Uint8Array(readFileSync(new URL(BITCOIN_ICON, ICONS)))).toEqual(built.files.get(`/${BITCOIN_ICON}`))
    expect(new Uint8Array(readFileSync(new URL(PRICES_ICON, ICONS)))).toEqual(built.files.get(`/${PRICES_ICON}`))
  })

  it('carries icons the browser draws as they are (an icon the person sees beside each node), vetted by their content', () => {
    for (const path of [`/${BITCOIN_ICON}`, `/${PRICES_ICON}`]) {
      const verdict = vetIcon(built.files.get(path) as Uint8Array)
      expect(verdict.ok, path).toBe(true)
    }
  })
})

describe('the scripts the build makes from the source', () => {
  const REACHES = ['XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'RTCPeerConnection', 'WebTransport', 'SharedWorker', 'new Worker(']

  it('is a Bitcoin page script that asks for the network in one place, and a prices page script that cannot reach out at all', () => {
    const bitcoin = textOf(built.files.get(BITCOIN_SCRIPT_PATH))
    const prices = textOf(built.files.get(PRICES_SCRIPT_PATH))
    expect(bitcoin.length).toBeGreaterThan(1000)
    expect(prices.length).toBeGreaterThan(1000)
    for (const reach of REACHES) {
      expect(bitcoin.includes(reach), `the Bitcoin script names ${reach}`).toBe(false)
      expect(prices.includes(reach), `the prices script names ${reach}`).toBe(false)
    }
    // The one request the Bitcoin page makes goes out through the page's own `fetch`; the client it is handed to only calls what it was given.
    expect(bitcoin.match(/globalThis\.fetch\(/g)).toHaveLength(1)
    expect(prices.match(/\bfetch\(/g) ?? []).toHaveLength(0)
  })
})

/** What the browser's offline host gives a page: the members a node's page uses, and a `fetch` of no network at all. */
function providedBy (script: string): Map<string, IntegrationImplementation> {
  const provided = new Map<string, IntegrationImplementation>()
  const orivonIntegration = {
    version: 0,
    provide: (code: string, implementation: IntegrationImplementation) => { provided.set(code, implementation) },
    refusal: (reason: string) => Object.assign(new Error(reason), { code: 'invalid' })
  }
  new Function('window', script)({ orivonIntegration })
  return provided
}

describe('the install\'s tests of each node, run in a host that has no network and no server', () => {
  const network = vi.fn(async () => { throw new TypeError('this host has no network') })
  afterEach(() => { vi.unstubAllGlobals(); network.mockClear() })

  const registry = createStandardRegistry(OFFICIAL_MODULES).asView()
  const nodeHost = (declaration: PageIntegration): StartedNode => {
    const script = textOf(built.files.get(declaration.id === BITCOIN_DECLARATION.id ? BITCOIN_SCRIPT_PATH : PRICES_SCRIPT_PATH))
    const provided = providedBy(script)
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
  const depsOf = (): ConformanceDeps => ({
    files: { origin: NODES_ORIGIN, read: async () => undefined },
    registry,
    startNode: async (declaration) => nodeHost(declaration)
  })

  it('passes the vectors of BTC_NET_0_1 that do not need a server, and skips the one that does, as it skips it for any node', async () => {
    vi.stubGlobal('fetch', network)
    expect(await checkNode(BITCOIN_DECLARATION, depsOf())).toEqual({ report: { passed: 2, answered: 0, ran: 2, skipped: 1, failed: [] } })
    expect(network).not.toHaveBeenCalled()
  })

  it('passes the vectors of ETH_PRICE_0_1 and BTC_PRICE_0_1 that do not need a server, and skips the one of each that does', async () => {
    vi.stubGlobal('fetch', network)
    expect(PRICES_DECLARATION.codes).toEqual([ETH_PRICE_CODE, BTC_PRICE_CODE])
    expect(await checkNode(PRICES_DECLARATION, depsOf())).toEqual({ report: { passed: 2, answered: 0, ran: 2, skipped: 2, failed: [] } })
    expect(network).not.toHaveBeenCalled()
  })
})
