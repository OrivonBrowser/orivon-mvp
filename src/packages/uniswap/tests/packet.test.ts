// test:changed reads src/main/integrations/ src/main/preinstalled/ src/standards/ scripts/build/
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { assemblePacket, builtPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import type { IntegrationImplementation } from '../../../contracts/index.js'
import { vetIcon } from '../../../main/integrations/icon-vetting.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { SWAP_DECLARATION, SWAP_ENTRY, SWAP_ICON, SWAP_ROW_ID, SWAP_SCRIPT_PATH, UNISWAP_APP_ID } from '../integration/declaration.js'
import { UNISWAP_PACKET } from '../main/index.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const decoder = new TextDecoder()
const textOf = (bytes: Uint8Array | undefined): string => decoder.decode(bytes)

let built: BuiltPacket
beforeAll(async () => {
  const all = await builtPackets(ROOT, { packets: [UNISWAP_PACKET], sites: [] })
  expect(all).toHaveLength(1)
  built = all[0] as BuiltPacket
}, 120_000)

describe('the files of the Uniswap packet, made from the package folder', () => {
  it('lists the site `uniswap.orivon.eth` for the swap declaration, published by the account that controls the names under orivon.eth', () => {
    expect(UNISWAP_PACKET).toEqual({ name: 'uniswap', address: 'uniswap.orivon.eth', ids: ['swap'], publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }, carries: [expect.objectContaining({ payment: 'builtin:uniswap', declaration: 'swap', executor: 'uniswap' })] })
    expect(SWAP_ROW_ID).toBe('https://uniswap.orivon.eth#swap')
    expect(built.store).toBe('uniswap')
  })

  it('holds the hidden page, its script, the picture and the manifest, and nothing else', () => {
    expect([...built.files.keys()].sort()).toEqual([`/${SWAP_ICON}`, `/${SWAP_ENTRY}`, SWAP_SCRIPT_PATH, MANIFEST_PATH].sort())
    expect(textOf(built.files.get(`/${SWAP_ENTRY}`))).toContain(`<script src="${SWAP_SCRIPT_PATH}"></script>`)
  })

  it('declares a payment integration that may read Ethereum and nothing else', () => {
    const manifest = JSON.parse(textOf(built.files.get(MANIFEST_PATH))) as Record<string, unknown>
    expect(manifest).toMatchObject({ orivonApiVersion: 0, id: UNISWAP_APP_ID, name: 'Uniswap', entry: SWAP_ENTRY, capabilities: {} })
    expect(manifest['integrations']).toEqual(JSON.parse(JSON.stringify([SWAP_DECLARATION])))
    expect(manifest['integrations']).toMatchObject([{ type: 'payment', id: 'swap', name: 'Uniswap', entry: 'swap.html', uses: [{ code: 'ETH_NET_0_1_READONLY' }] }])
    expect(SWAP_DECLARATION.uses).toHaveLength(1)
    expect(SWAP_DECLARATION.capabilities).toBeUndefined()
  })

  it('puts the same files under the same hash every time they are made, and draws the package\'s own mark', async () => {
    const script = { [SWAP_SCRIPT_PATH]: textOf(built.files.get(SWAP_SCRIPT_PATH)) }
    const { packet } = await import('../packet.js')
    const again = await assemblePacket(UNISWAP_PACKET, packet, script)
    expect(again.site.bundleHash).toBe(built.site.bundleHash)
    const mark = new Uint8Array(readFileSync(new URL('../icon.svg', import.meta.url)))
    expect(built.files.get(`/${SWAP_ICON}`)).toEqual(mark)
    expect(vetIcon(mark).ok).toBe(true)
  })
})

describe('the script the build makes from the source', () => {
  const script = (): string => textOf(built.files.get(SWAP_SCRIPT_PATH))

  it('asks for no network', () => {
    expect(script().length).toBeGreaterThan(1000)
    for (const reach of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'RTCPeerConnection', 'WebTransport', 'SharedWorker', 'new Worker(']) {
      expect(script().includes(reach), `the Uniswap script names ${reach}`).toBe(false)
    }
  })

  // The offline host a page's vectors run in at install: the page provides its functions, and nothing answers a code it asks for.
  it('provides every function of FACILITATOR_0_2 and passes the module\'s vectors', async () => {
    const provided = new Map<string, IntegrationImplementation>()
    const orivonIntegration = {
      version: 0,
      provide: (code: string, implementation: IntegrationImplementation) => { provided.set(code, implementation) },
      refusal: (reason: string) => Object.assign(new Error(reason), { code: 'invalid' }),
      condition: () => {}
    }
    new Function('window', script())({ orivonIntegration })
    const registry = createStandardRegistry(OFFICIAL_MODULES)
    const module = OFFICIAL_MODULES.find((each) => each.code === 'FACILITATOR_0_2')
    expect([...provided.keys()]).toEqual(['FACILITATOR_0_2'])
    expect(Object.keys(provided.get('FACILITATOR_0_2') ?? {}).sort()).toEqual(Object.keys(module?.functions ?? {}).sort())
    const vectors = module?.behaviour.vectors ?? []
    expect(vectors.length).toBeGreaterThan(0)
    // Every vector is a request that is not well formed: the browser refuses it before the page is asked.
    for (const vector of vectors) expect(registry.checkCall('FACILITATOR_0_2', vector.fn, vector.args as unknown[]).ok, vector.fn).toBe(false)
  })
})
