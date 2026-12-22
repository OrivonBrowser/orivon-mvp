import { beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { assemblePacket, builtPackets } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { MANIFEST_PATH } from '../../../../broker/policy/canonical-path.js'
import { listedFiles } from '../../../../main/shipped-bundle/listed-files.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { PREINSTALLED_PACKETS } from '../../../preinstalled.js'
import { BOLTZ_CODE, BOLTZ_DECLARATION, BOLTZ_DECLARATION_ID, BOLTZ_ENTRY, BOLTZ_ICON_PATH, BOLTZ_PACKAGE_ID, BOLTZ_SCRIPT_PATH, BOLTZ_SERVER, SWAP_DECLARATION, SWAP_ENTRY, SWAP_SCRIPT_PATH } from '../../integration/declaration.js'
import { packet } from '../../packet.js'
import { BOLTZ_PACKET } from '../index.js'

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))
const SCRIPTS = { [BOLTZ_SCRIPT_PATH]: 'console.log("boltz")', [SWAP_SCRIPT_PATH]: 'console.log("swap")' }

describe('the Boltz package as a packet', () => {
  it('is listed for the build to pre-install, from the name its site is added from', () => {
    expect(PREINSTALLED_PACKETS).toContain(BOLTZ_PACKET)
    expect(BOLTZ_PACKET).toMatchObject({ name: 'boltz', address: 'boltz.orivon.eth', ids: [BOLTZ_DECLARATION_ID, 'swap'], later: ['swap'], publisher: { kind: 'owner' } })
    expect(originOf(BOLTZ_PACKET)).toBe('https://boltz.orivon.eth')
  })

  it('assembles into the files of a site whose manifest is the package and declares the node and the swap', async () => {
    const built = await assemblePacket(BOLTZ_PACKET, packet, SCRIPTS)
    expect(built.store).toBe('boltz')
    expect(built.site).toMatchObject({ address: 'boltz.orivon.eth', folder: 'boltz', ids: [BOLTZ_DECLARATION_ID, 'swap'] })
    expect([...built.files.keys()].sort()).toEqual([`/${BOLTZ_ENTRY}`, `/${SWAP_ENTRY}`, `/${BOLTZ_ICON_PATH}`, BOLTZ_SCRIPT_PATH, SWAP_SCRIPT_PATH, MANIFEST_PATH].sort())
    const read = await listedFiles(originOf(BOLTZ_PACKET), built.files)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.manifest.id).toBe(BOLTZ_PACKAGE_ID)
    expect(read.manifest.integrations).toEqual([BOLTZ_DECLARATION, SWAP_DECLARATION])
    expect(read.manifest.package).toMatchObject({ picture: BOLTZ_ICON_PATH })
    expect(read.bundleHash).toBe(built.site.bundleHash)
  })

  it('declares one network node that answers BOLTZ_NET_0_1 from one required server, with an icon of its own', () => {
    expect(BOLTZ_DECLARATION).toMatchObject({ type: 'network-node', hosting: 'page', entry: BOLTZ_ENTRY, icon: BOLTZ_ICON_PATH, codes: [BOLTZ_CODE] })
    expect(BOLTZ_DECLARATION.capabilities).toEqual({ net: { https: { connect: [BOLTZ_SERVER] } } })
    expect(BOLTZ_DECLARATION).not.toHaveProperty('net')
  })

  it('declares the swap as a payment from Bitcoin to Lightning that reaches no network of its own', () => {
    expect(SWAP_DECLARATION).toMatchObject({ type: 'payment', id: 'swap', name: 'Boltz', hosting: 'page', entry: SWAP_ENTRY, legs: ['lightning:BTC>LN'] })
    expect(SWAP_DECLARATION).not.toHaveProperty('capabilities')
    expect(SWAP_DECLARATION.uses?.map((use) => use.code)).toEqual(['BOLTZ_NET_0_1', 'BTC_NET_0_1_READONLY'])
  })

  it('puts the same files under the same hash every time they are made', async () => {
    const first = await assemblePacket(BOLTZ_PACKET, packet, SCRIPTS)
    const again = await assemblePacket(BOLTZ_PACKET, packet, SCRIPTS)
    expect(again.site.bundleHash).toBe(first.site.bundleHash)
    expect((await assemblePacket(BOLTZ_PACKET, packet, { ...SCRIPTS, [BOLTZ_SCRIPT_PATH]: 'console.log("other")' })).site.bundleHash).not.toBe(first.site.bundleHash)
  })
})

describe('the files the build makes from the source', () => {
  const REACHES = ['XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'RTCPeerConnection', 'WebTransport', 'SharedWorker', 'new Worker(', 'electron']
  let built: BuiltPacket | undefined

  beforeAll(async () => { built = (await builtPackets(ROOT, { packets: [BOLTZ_PACKET], sites: [] }))[0] }, 120_000)

  it('is a page script that asks for the network in one place, and carries no code of the browser', () => {
    const script = new TextDecoder().decode(built?.files.get(BOLTZ_SCRIPT_PATH))
    expect(script.length).toBeGreaterThan(1000)
    for (const reach of REACHES) expect(script.includes(reach), `the Boltz script names ${reach}`).toBe(false)
    // The one request the page makes goes out through its own `fetch`; the client it is handed to only calls what it was given.
    expect(script.match(/globalThis\.fetch\(/g)).toHaveLength(1)
  })

  it('gives the swap a script that reaches no network at all, and the swap page only its script', () => {
    const script = new TextDecoder().decode(built?.files.get(SWAP_SCRIPT_PATH))
    expect(script.length).toBeGreaterThan(1000)
    for (const reach of [...REACHES, 'fetch(']) expect(script.includes(reach), `the swap script names ${reach}`).toBe(false)
    expect(new TextDecoder().decode(built?.files.get(`/${SWAP_ENTRY}`)).match(/<script/g)).toHaveLength(1)
  })

  it('gives a package whose page the browser serves under the sandbox every host page gets: the document loads its script and nothing else', () => {
    const page = new TextDecoder().decode(built?.files.get(`/${BOLTZ_ENTRY}`))
    expect(page).toContain(`<script src="${BOLTZ_SCRIPT_PATH}"></script>`)
    expect(page.match(/<script/g)).toHaveLength(1)
    expect(page).not.toMatch(/https?:/)
  })
})
