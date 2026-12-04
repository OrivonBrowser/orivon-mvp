import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { RECORDED, pieceBytes, pieceHash as heldHash } from '../../client/ethstorage/tests/recorded-pieces.js'
import { builtPackets } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { scriptImplementation } from '../../../../../scripts/build/bundles/script-implementation.js'
import { MANIFEST_PATH } from '../../../../broker/policy/canonical-path.js'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { PACKAGE_LIMITS } from '../../../../contracts/index.js'
import type { PairedNames } from '../../../../integrations/package-name.js'
import { DDOC_PATH } from '../../../../loader/ddoc-declaration.js'
import { parseManifest } from '../../../../loader/manifest/manifest.js'
import { BUILTIN_MARK_FILES } from '../../../../main/integrations/builtins/mark-digests.js'
import { createInstallRunner } from '../../../../main/integrations/install-runner.js'
import { digestOf, vetIcon } from '../../../../main/integrations/icon-vetting.js'
import { schemeConformance } from '../../../../main/integrations/scheme-conformance.js'
import { createTurns } from '../../../../main/integrations/turns.js'
import { ORIGIN, createRig } from '../../../../main/integrations/tests/install-rig.js'
import type { Rig } from '../../../../main/integrations/tests/install-rig.js'
import type { NodeHosting } from '../../../../main/integrations/node-hosting.js'
import { pairedNamesOf, listSites } from '../../../../main/preinstalled/listed.js'
import { originOf } from '../../../../main/preinstalled/snapshot.js'
import { startPreinstalls } from '../../../../main/preinstalled/start.js'
import { PREINSTALLED_SITES } from '../../../../main/preinstalled/sites.js'
import { PUBLISHER } from '../../../../main/preinstalled/tests/site-fixture.js'
import {
  WEB3_ADDRESS, WEB3_DECLARATION, WEB3_DECLARATION_ID, WEB3_ETHSTORAGE_WORKER_PATH, WEB3_ICON_PATH, WEB3_NAME, WEB3_ORIGIN, WEB3_PACKAGE, WEB3_PACKAGE_INFO, WEB3_ROW_ID, WEB3_SCRIPT_PATH
} from '../../integration/declaration.js'
import { HOST_PAGE } from '../../integration/pages.js'
import { WEB3_PACKET } from '../index.js'

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))
const REACHES = ['XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'RTCPeerConnection', 'WebTransport', 'SharedWorker']
const text = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes)

let built: BuiltPacket
// One build for the whole file: the page script and the worker are bundled, and the files hashed as a bundle.
beforeAll(async () => {
  const all = await builtPackets(ROOT, { packets: [WEB3_PACKET], sites: [] })
  built = all[0] as BuiltPacket
}, 120_000)

describe('the web3 packet the build makes', () => {
  it('is the package folder as a site: the page, its script, the worker, the picture and the manifest, listed under the hash the list records', () => {
    expect(built.store).toBe('web3')
    expect([...built.files.keys()].sort()).toEqual(['/index.html', MANIFEST_PATH, `/${WEB3_ICON_PATH}`, WEB3_SCRIPT_PATH, WEB3_ETHSTORAGE_WORKER_PATH].sort())
    expect(text(built.files.get('/index.html'))).toBe(HOST_PAGE)
    expect(built.site).toMatchObject({ address: 'web3.orivon.eth', folder: 'web3', ids: ['web3'], publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' } })
    expect(built.site.bundleHash).toMatch(/^sha256:[0-9a-f]{64}$/)
  })

  it('is the same files under the same hash every time it is made', async () => {
    const again = (await builtPackets(ROOT, { packets: [WEB3_PACKET], sites: [] }))[0] as BuiltPacket
    expect(again.site.bundleHash).toBe(built.site.bundleHash)
  }, 120_000)

  it('declares the package orivon.web3 and, in it, the integration that serves web3:// as the browser has always declared it, with a picture', () => {
    const parsed = parseManifest(text(built.files.get(MANIFEST_PATH)))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.manifest.id).toBe(WEB3_PACKAGE)
    expect(WEB3_PACKAGE).toBe('orivon.web3')
    const [declared, ...others] = parsed.manifest.integrations ?? []
    expect(others).toEqual([])
    expect(declared).toEqual({ ...WEB3_DECLARATION, icon: WEB3_ICON_PATH })
    expect(WEB3_DECLARATION).toMatchObject({ type: 'protocol', id: 'web3', name: 'web3:// on Ethereum', hosting: 'page', schemes: ['web3'] })
    expect(WEB3_DECLARATION.uses?.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY', 'NAMES_0_2_READONLY'])
    expect(parsed.manifest.package).toEqual(WEB3_PACKAGE_INFO)
    expect((WEB3_PACKAGE_INFO.summary ?? '').length).toBeLessThanOrEqual(PACKAGE_LIMITS.summaryLength)
    expect(parsed.manifest.assets).not.toContain('index.html')
  })

  it('carries a picture the browser draws, which is the mark Orivon\'s own features show', () => {
    const bytes = built.files.get(`/${WEB3_ICON_PATH}`) as Uint8Array
    const verdict = vetIcon(bytes)
    expect(verdict.ok).toBe(true)
    expect(digestOf(bytes)).toBe(BUILTIN_MARK_FILES['orivon.png'])
  })

  it('is listed under the address web3.orivon.eth, which is the one origin the browser pairs the name orivon.web3 with', () => {
    expect(WEB3_PACKET).toEqual({ name: 'web3', address: WEB3_ADDRESS, ids: [WEB3_DECLARATION_ID], publisher: PREINSTALLED_SITES[0]?.publisher })
    expect(originOf(built.site)).toBe(WEB3_ORIGIN)
    expect(WEB3_ROW_ID).toBe('https://web3.orivon.eth#web3')
    const listed = listSites([WEB3_PACKET], [], [{ store: 'web3', bundleHash: built.site.bundleHash }], '/nowhere')
    const paired = pairedNamesOf(listed.packets)
    expect(paired('orivon.web3', WEB3_ORIGIN)).toBe(true)
    expect(paired('orivon.web3', 'https://web3.example')).toBe(false)
    expect(integrationPrincipal(WEB3_ORIGIN, WEB3_DECLARATION_ID)).toBe(`integration:${WEB3_ORIGIN}#web3`)
  })
})

describe('the scripts the build makes from the source', () => {
  it('is a page script that asks for the network in one place and starts one worker', () => {
    const source = text(built.files.get(WEB3_SCRIPT_PATH))
    expect(source.length).toBeGreaterThan(1000)
    for (const reach of REACHES) expect(source.includes(reach), `the script names ${reach}`).toBe(false)
    expect(source.match(/new Worker\(/g)).toHaveLength(1)
    expect(source.match(/(?<![.\w$])fetch\(/g)).toHaveLength(1)
    expect(source).toContain(JSON.stringify(WEB3_ETHSTORAGE_WORKER_PATH))
    expect(source).not.toContain('trusted')
  })

  it('is a worker that carries the KZG library and the trusted setup, can reach nothing at all, and answers a piece with the hash Ethereum holds for it', () => {
    const worker = text(built.files.get(WEB3_ETHSTORAGE_WORKER_PATH))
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
})

describe('the packet added at a profile\'s first start', () => {
  const PAIRED: PairedNames = (name, origin) => name === WEB3_PACKAGE && origin === ORIGIN
  const rigs: Rig[] = []
  afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })
  const rig = (): Rig => { const made = createRig({ paired: PAIRED }); rigs.push(made); return made }
  /** A host that answers the page script's own functions: the install tests the web3 page as it would in a host of its own, with no network and no grant. */
  const nodes: NodeHosting = {
    start: async () => ({ ok: true, invokeFor: (code) => scriptImplementation(text(built.files.get(WEB3_SCRIPT_PATH)), code).call, end: async () => undefined })
  }
  const installDeps = (made: Rig): Rig['deps'] => ({ ...made.deps, nodes, extraConformance: schemeConformance })
  const serve = (made: Rig): void => {
    for (const key of Object.keys(made.routes)) delete made.routes[key]
    for (const [path, body] of built.files) made.routes[`${ORIGIN}${path}`] = { body }
    made.routes[`${ORIGIN}${DDOC_PATH}`] = { status: 404, body: new Uint8Array() }
  }

  it('is added with the answer and the record an Add of the same files gives, held to every offline vector of web3 without a server', async () => {
    const network = rig()
    serve(network)
    await createInstallRunner(installDeps(network)).install({ hintedUrl: `${ORIGIN}/` })
    const made = rig()
    const site = { ...built.site, address: new URL(ORIGIN).host, publisher: PUBLISHER }
    const result = await startPreinstalls({ install: installDeps(made), turns: createTurns(), userData: made.userData, privateSession: false, sites: [{ site, read: async () => built.files }] })
    expect(result).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    const principal = integrationPrincipal(ORIGIN, WEB3_DECLARATION_ID) ?? ''
    const rows = (target: Rig) => target.integrations.entries().filter((entry) => !entry.builtIn).map(({ installedAt: _at, ...rest }) => rest)
    // The integration and the row of Load sites from its declaration brings, which the install adds with it.
    expect(rows(made).map((row) => row.id)).toEqual([`${ORIGIN}#web3`, `${ORIGIN}#web3@web3`])
    expect(rows(made)).toEqual(rows(network))
    const strip = ({ grantedAt: _granted, conformance, publisher: _publisher, ...rest }: NonNullable<ReturnType<Rig['integrations']['grants']['get']>>) => ({ ...rest, conformance: conformance === undefined ? undefined : { ...conformance, at: undefined } })
    const pre = made.integrations.grants.get(principal)
    const net = network.integrations.grants.get(principal)
    expect(pre).toBeDefined()
    expect(strip(pre!)).toEqual(strip(net!))
    expect(pre?.bundleHash).toBe(built.site.bundleHash)
    // The install ran the scheme file's offline vectors through the page, and none of them failed or needed a server.
    expect(pre?.conformance).toMatchObject({ failed: [] })
    expect(pre?.conformance?.ran).toBeGreaterThanOrEqual(13)
    expect(made.ledger.granted(principal)).toEqual(network.ledger.granted(principal))
    expect(made.packageNames.of(ORIGIN)).toEqual(network.packageNames.of(ORIGIN))
    expect(made.packageNames.of(ORIGIN)).toMatchObject({ name: WEB3_PACKAGE, title: WEB3_NAME })
    // EthStorage's server is declared optional, so the question draws it off and the record keeps it off, as it does for an Add.
    expect(pre?.grants.filter((grant) => grant.id.startsWith('net:')).map((grant) => grant.on)).toEqual([false])
  })
})
