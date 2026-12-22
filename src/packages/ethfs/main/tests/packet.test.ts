import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { builtPackets } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { scriptImplementation } from '../../../../../scripts/build/bundles/script-implementation.js'
import { MANIFEST_PATH } from '../../../../broker/policy/canonical-path.js'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { PACKAGE_LIMITS } from '../../../../contracts/index.js'
import type { PairedNames } from '../../../../integrations/package-name.js'
import { DDOC_PATH } from '../../../../loader/ddoc-declaration.js'
import { parseManifest } from '../../../../loader/manifest/manifest.js'
import { createInstallRunner } from '../../../../main/integrations/install-runner.js'
import { vetIcon } from '../../../../main/integrations/icon-vetting.js'
import { schemeConformance } from '../../../../main/integrations/scheme-conformance.js'
import { createTurns } from '../../../../main/integrations/turns.js'
import { ORIGIN, createRig } from '../../../../main/integrations/tests/install-rig.js'
import type { Rig } from '../../../../main/integrations/tests/install-rig.js'
import type { NodeHosting } from '../../../../main/integrations/node-hosting.js'
import { pairedNamesOf, listSites } from '../../../../main/preinstalled/listed.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { startPreinstalls } from '../../../../main/preinstalled/start.js'
import { PREINSTALLED_SITES } from '../../../../main/preinstalled/sites.js'
import { PUBLISHER } from '../../../../main/preinstalled/tests/site-fixture.js'
import { PREINSTALLED_PACKETS } from '../../../preinstalled.js'
import {
  ETHEREUM_CODE, ETHFS_ADDRESS, ETHFS_CODE, ETHFS_DECLARATION, ETHFS_DECLARATION_ID, ETHFS_ICON_PATH, ETHFS_NAME, ETHFS_NODE_DECLARATION, ETHFS_NODE_ENTRY, ETHFS_NODE_ID, ETHFS_NODE_ROW_ID,
  ETHFS_NODE_SCRIPT_PATH, ETHFS_ORIGIN, ETHFS_PACKAGE, ETHFS_PACKAGE_INFO, ETHFS_ROW_ID, ETHFS_SCRIPT_PATH, PLAN_CODE
} from '../../integration/declaration.js'
import { NODE_PAGE } from '../../integration/pages.js'
import { ETHFS_PACKET } from '../index.js'

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))
const REACHES = ['XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'RTCPeerConnection', 'WebTransport', 'SharedWorker', 'fetch(', 'new Worker(']
const text = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes)

let built: BuiltPacket
// One build for the whole file: the page script is bundled, and the files hashed as a bundle.
beforeAll(async () => {
  const all = await builtPackets(ROOT, { packets: [ETHFS_PACKET], sites: [] })
  built = all[0] as BuiltPacket
}, 120_000)

describe('the EthFS packet the build makes', () => {
  it('is the package folder as a site: the node\'s page, the two scripts, the picture and the manifest, listed under the hash the list records', () => {
    expect(built.store).toBe('ethfs')
    expect([...built.files.keys()].sort()).toEqual([`/${ETHFS_NODE_ENTRY}`, MANIFEST_PATH, `/${ETHFS_ICON_PATH}`, ETHFS_SCRIPT_PATH, ETHFS_NODE_SCRIPT_PATH].sort())
    expect(text(built.files.get(`/${ETHFS_NODE_ENTRY}`))).toBe(NODE_PAGE)
    expect(built.site).toMatchObject({ address: 'ethfs.orivon.eth', folder: 'ethfs', ids: ['eth', 'ethfs'], publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' } })
    expect(built.site.bundleHash).toMatch(/^sha256:[0-9a-f]{64}$/)
  })

  it('is the same files under the same hash every time it is made', async () => {
    const again = (await builtPackets(ROOT, { packets: [ETHFS_PACKET], sites: [] }))[0] as BuiltPacket
    expect(again.site.bundleHash).toBe(built.site.bundleHash)
  }, 120_000)

  it('declares the package orivon.ethfs and, in it, the integration that serves eth:// with its row of Load sites from, the network node of ETHFS_0_1, and a picture', () => {
    const parsed = parseManifest(text(built.files.get(MANIFEST_PATH)))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.manifest.id).toBe(ETHFS_PACKAGE)
    expect(ETHFS_PACKAGE).toBe('orivon.ethfs')
    const [declared, node, ...others] = parsed.manifest.integrations ?? []
    expect(others).toEqual([])
    expect(declared).toEqual({ ...ETHFS_DECLARATION, icon: ETHFS_ICON_PATH })
    expect(node).toEqual({ ...ETHFS_NODE_DECLARATION, icon: ETHFS_ICON_PATH })
    expect(ETHFS_DECLARATION).toMatchObject({ type: 'protocol', id: 'eth', name: 'eth:// on Ethereum', hosting: 'worker', entry: ETHFS_SCRIPT_PATH.slice(1), schemes: ['eth'], identity: 'ethfs' })
    expect(ETHFS_DECLARATION.loadRows).toEqual([expect.objectContaining({ record: 'ethfs', place: 'early', source: 'Files on Ethereum' })])
    expect(ETHFS_DECLARATION.uses?.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY'])
    expect(ETHFS_DECLARATION.capabilities?.net).toBeUndefined()
    expect(parsed.manifest.package).toEqual(ETHFS_PACKAGE_INFO)
    expect((ETHFS_PACKAGE_INFO.summary ?? '').length).toBeLessThanOrEqual(PACKAGE_LIMITS.summaryLength)
    expect(parsed.manifest.entry).toBe(ETHFS_NODE_ENTRY)
    expect(parsed.manifest.assets).not.toContain(ETHFS_NODE_ENTRY)
  })

  it('declares the node as a network node of ETHFS_0_1 that reads over the Ethereum read-only code and stores through the wallet\'s plan group, and no socket or capability of its own', () => {
    expect(ETHFS_NODE_DECLARATION).toMatchObject({ type: 'network-node', id: ETHFS_NODE_ID, name: 'EthFS', hosting: 'page', entry: ETHFS_NODE_ENTRY, codes: ['ETHFS_0_1'] })
    expect(ETHFS_CODE).toBe('ETHFS_0_1')
    expect(ETHFS_NODE_DECLARATION.uses?.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY', 'ETH_0_1_PLAN'])
    expect([ETHEREUM_CODE, PLAN_CODE]).toEqual(['ETH_NET_0_1_READONLY', 'ETH_0_1_PLAN'])
    for (const use of ETHFS_NODE_DECLARATION.uses ?? []) expect(use.why.length, use.code).toBeGreaterThan(20)
    expect(ETHFS_NODE_DECLARATION.capabilities).toBeUndefined()
    expect(ETHFS_NODE_DECLARATION).not.toHaveProperty('net')
    expect(ETHFS_NODE_ROW_ID).toBe('https://ethfs.orivon.eth#ethfs')
  })

  it('carries a picture the browser draws', () => {
    expect(vetIcon(built.files.get(`/${ETHFS_ICON_PATH}`) as Uint8Array).ok).toBe(true)
  })

  it('is listed under the address ethfs.orivon.eth, which is the one origin the browser pairs the name orivon.ethfs with, before web3', () => {
    expect(ETHFS_PACKET).toEqual({ name: 'ethfs', address: ETHFS_ADDRESS, ids: [ETHFS_DECLARATION_ID, ETHFS_NODE_ID], publisher: PREINSTALLED_SITES[0]?.publisher })
    expect(originOf(built.site)).toBe(ETHFS_ORIGIN)
    expect(ETHFS_ROW_ID).toBe('https://ethfs.orivon.eth#eth')
    const names = PREINSTALLED_PACKETS.map((each) => each.name)
    expect(names.indexOf('ethfs')).toBeGreaterThan(-1)
    expect(names.indexOf('ethfs')).toBeLessThan(names.indexOf('web3'))
    const listed = listSites([ETHFS_PACKET], [], [{ store: 'ethfs', bundleHash: built.site.bundleHash, namespaces: [], look: built.look, ...built.facts }], '/nowhere')
    const paired = pairedNamesOf(listed.packets)
    expect(paired('orivon.ethfs', ETHFS_ORIGIN)).toBe(true)
    expect(paired('orivon.ethfs', 'https://ethfs.example')).toBe(false)
    expect(integrationPrincipal(ETHFS_ORIGIN, ETHFS_DECLARATION_ID)).toBe(`integration:${ETHFS_ORIGIN}#eth`)
  })
})

describe('the scripts the build makes from the source', () => {
  it('is a protocol script that can reach nothing at all: Ethereum is read only through the code the declaration names', () => {
    const source = text(built.files.get(ETHFS_SCRIPT_PATH))
    expect(source.length).toBeGreaterThan(1000)
    for (const reach of REACHES) expect(source.includes(reach), `the script names ${reach}`).toBe(false)
    expect(source).toContain('ETH_NET_0_1_READONLY')
    expect(source).toContain('PROTOCOL_0_1')
    expect(source).not.toContain('ETH_0_1_PLAN')
  })

  it('is a node page script that can reach nothing at all: Ethereum is read through the one read-only code and a store is a plan handed to the wallet, and it answers ETHFS_0_1', () => {
    const source = text(built.files.get(ETHFS_NODE_SCRIPT_PATH))
    expect(source.length).toBeGreaterThan(1000)
    for (const reach of REACHES) expect(source.includes(reach), `the script names ${reach}`).toBe(false)
    expect(source).toContain('ETH_NET_0_1_READONLY')
    expect(source).toContain('ETH_0_1_PLAN')
    expect(source).toContain('ETHFS_0_1')
    expect(source).not.toContain('PROTOCOL_0_1')
    expect(source).not.toMatch(/ETH_0_1[^_]/)
  })
})

describe('the packet added at a profile\'s first start', () => {
  const PAIRED: PairedNames = (name, origin) => name === ETHFS_PACKAGE && origin === ORIGIN
  const rigs: Rig[] = []
  afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })
  const rig = (): Rig => { const made = createRig({ paired: PAIRED }); rigs.push(made); return made }
  /** A host that answers the page script's own functions, the script of the integration it starts: the install tests each page as it would in a host of its own, with no network and no grant. */
  const nodes: NodeHosting = {
    start: async ({ declaration }) => {
      const path = declaration.type === 'network-node' ? ETHFS_NODE_SCRIPT_PATH : ETHFS_SCRIPT_PATH
      return { ok: true, invokeFor: (code) => scriptImplementation(text(built.files.get(path)), code).call, end: async () => undefined }
    }
  }
  const installDeps = (made: Rig): Rig['deps'] => ({ ...made.deps, nodes, extraConformance: schemeConformance })
  const serve = (made: Rig): void => {
    for (const key of Object.keys(made.routes)) delete made.routes[key]
    for (const [path, body] of built.files) made.routes[`${ORIGIN}${path}`] = { body }
    made.routes[`${ORIGIN}${DDOC_PATH}`] = { status: 404, body: new Uint8Array() }
  }

  it('is added with the answer and the record an Add of the same files gives, and brings its row of Load sites from', async () => {
    const network = rig()
    serve(network)
    await createInstallRunner(installDeps(network)).install({ hintedUrl: `${ORIGIN}/` })
    const made = rig()
    const site = { ...built.site, address: new URL(ORIGIN).host, publisher: PUBLISHER }
    const result = await startPreinstalls({ install: installDeps(made), turns: createTurns(), userData: made.userData, privateSession: false, sites: [{ site, read: async () => built.files }] })
    expect(result).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    const principal = integrationPrincipal(ORIGIN, ETHFS_DECLARATION_ID) ?? ''
    const rows = (target: Rig) => target.integrations.entries().filter((entry) => !entry.builtIn).map(({ installedAt: _at, ...rest }) => rest)
    expect(rows(made).map((row) => row.id)).toEqual([`${ORIGIN}#eth`, `${ORIGIN}#eth@ethfs`, `${ORIGIN}#ethfs`])
    expect(rows(made)).toEqual(rows(network))
    const strip = ({ grantedAt: _granted, conformance, publisher: _publisher, ...rest }: NonNullable<ReturnType<Rig['integrations']['grants']['get']>>) => ({ ...rest, conformance: conformance === undefined ? undefined : { ...conformance, at: undefined } })
    const pre = made.integrations.grants.get(principal)
    const net = network.integrations.grants.get(principal)
    expect(pre).toBeDefined()
    expect(strip(pre!)).toEqual(strip(net!))
    expect(pre?.bundleHash).toBe(built.site.bundleHash)
    expect(pre?.conformance).toMatchObject({ failed: [] })
    expect(made.ledger.granted(principal)).toEqual(network.ledger.granted(principal))
    expect(made.packageNames.of(ORIGIN)).toEqual(network.packageNames.of(ORIGIN))
    expect(made.packageNames.of(ORIGIN)).toMatchObject({ name: ETHFS_PACKAGE, title: ETHFS_NAME })
    // The integration declares no server: Ethereum is read through the person's nodes, so the record holds no network grant.
    expect(pre?.grants.filter((grant) => grant.id.startsWith('net:'))).toEqual([])
    // The node is added with the same answer and record, tested through its own page and its own script, and it too holds no network grant: it reads through the person's nodes and stores through the wallet.
    const nodePrincipal = integrationPrincipal(ORIGIN, ETHFS_NODE_ID) ?? ''
    const nodePre = made.integrations.grants.get(nodePrincipal)
    const nodeNet = network.integrations.grants.get(nodePrincipal)
    expect(nodePre).toBeDefined()
    expect(strip(nodePre!)).toEqual(strip(nodeNet!))
    expect(nodePre?.bundleHash).toBe(built.site.bundleHash)
    expect(nodePre?.conformance).toMatchObject({ failed: [] })
    expect(nodePre?.grants.filter((grant) => grant.id.startsWith('net:'))).toEqual([])
  })
})
