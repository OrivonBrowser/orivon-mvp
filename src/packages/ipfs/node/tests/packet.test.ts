// test:changed reads scripts/build/ src/main/preinstalled/
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { pageScript } from '../../../../../scripts/build/bundles/page-script.js'
import { assemblePacket, packetContent } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import type { PacketListing } from '../../../../main/shipped-bundle/packet.js'
import type { PinnedFile } from '../../../../protocols/local-node/protocol.js'
import { IPFS_ADDRESS, IPFS_APP_ID, IPFS_ICON, IPFS_NODE_DECLARATION, IPFS_NODE_DECLARATION_ID, NODE_API_PORT, NODE_ENTRY, NODE_SCRIPT_PATH, STORAGE_WORKER_PATH } from '../declaration.js'
import { IPFS_DECLARATION, IPFS_DECLARATION_ID, READER_ENTRY, READER_SCRIPT_PATH } from '../../integration/declaration.js'
import { IPFS_GUI, IPFS_GUI_SCRIPT_PATH } from '../../gui/paths.js'
import { ipfsManifest } from '../../manifest.js'
import { IPFS_PINNING_DECLARATION, IPFS_PINNING_DECLARATION_ID, PINNING_ENTRY, PINNING_SCRIPT_PATH } from '../../pinning/declaration.js'
import { IPFS_TUNNEL_DECLARATION, IPFS_TUNNEL_DECLARATION_ID, TUNNEL_ENTRY, TUNNEL_SCRIPT_PATH } from '../../tunnel/declaration.js'
import { NODE_PINS } from '../pins.js'
import { createPacket, nodeFiles, nodeFilesDirectory, packet } from '../../packet.js'
import { IPFS_PACKET } from '../../main/index.js'
import { PREINSTALLED_PACKETS } from '../../../preinstalled.js'

const listing: PacketListing = { ...IPFS_PACKET, publisher: { kind: 'fixed' } }
const scripts = { [NODE_SCRIPT_PATH]: 'console.log("page")', [STORAGE_WORKER_PATH]: 'console.log("storage")', [READER_SCRIPT_PATH]: 'console.log("reader")', [TUNNEL_SCRIPT_PATH]: 'console.log("tunnel")', [IPFS_GUI_SCRIPT_PATH]: 'console.log("gui")', [PINNING_SCRIPT_PATH]: 'console.log("pinning")' }

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

/** A folder holding small files, and the pins that name them. */
function pinned (names: readonly string[]): { directory: string, pins: PinnedFile[] } {
  const directory = mkdtempSync(join(tmpdir(), 'orivon-ipfs-node-'))
  folders.push(directory)
  mkdirSync(directory, { recursive: true })
  const pins = names.map((name): PinnedFile => {
    const bytes = Buffer.from(`the bytes of ${name}`)
    writeFileSync(join(directory, name), bytes)
    return { name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
  })
  return { directory, pins }
}

describe('the IPFS package as a packet', () => {
  it('is listed for the build to pre-install, before web3://, from the name its site is added from', () => {
    expect(PREINSTALLED_PACKETS).toContain(IPFS_PACKET)
    expect(IPFS_PACKET).toMatchObject({ name: 'ipfs', address: IPFS_ADDRESS, ids: [IPFS_NODE_DECLARATION_ID, IPFS_DECLARATION_ID, IPFS_TUNNEL_DECLARATION_ID, IPFS_PINNING_DECLARATION_ID], publisher: { kind: 'owner' } })
    expect(originOf(IPFS_PACKET)).toBe('https://ipfs.orivon.eth')
    const names = PREINSTALLED_PACKETS.map((each) => each.name)
    expect(names.indexOf('ipfs')).toBeGreaterThan(-1)
    expect(names.indexOf('ipfs')).toBeLessThan(names.indexOf('web3'))
  })

  it('is a module the build bundles for the browser and runs with no require: its scripts and manifest read without the node\'s files', async () => {
    const content = await packetContent(fileURLToPath(new URL('../../../../..', import.meta.url)), 'src/packages', 'ipfs')
    expect(Object.keys(content.scripts).sort()).toEqual([NODE_SCRIPT_PATH, STORAGE_WORKER_PATH, READER_SCRIPT_PATH, TUNNEL_SCRIPT_PATH, PINNING_SCRIPT_PATH, IPFS_GUI_SCRIPT_PATH].sort())
    expect(JSON.parse(content.manifest(['node.js'])).id).toBe(IPFS_APP_ID)
  })

  it('bundles the page and the storage Worker each into one script the browser loads with nothing beside it', async () => {
    const root = fileURLToPath(new URL('../../../../..', import.meta.url))
    const content = await packetContent(root, 'src/packages', 'ipfs')
    for (const source of Object.values(content.scripts)) expect(await pageScript(root, source, 'orivonPacket')).not.toMatch(/require\(['"]node:/)
  }, 120_000)

  it('declares one network node that holds the API port on loopback, the peers it reaches, its two resolvers by name and a secret, and needs no tab', () => {
    expect(IPFS_NODE_DECLARATION).toMatchObject({ type: 'network-node', hosting: 'page', local: true, background: true, codes: ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3'] })
    expect(IPFS_NODE_DECLARATION.capabilities).toEqual({ net: { tcp: { connect: ['*:*', `localhost:${String(NODE_API_PORT)}`, '1.1.1.1:53', '1.0.0.1:53'], listen: { local: [String(NODE_API_PORT)], network: ['49152-65151'] }, router: ['49152-65151'] }, concurrentSockets: 300 }, secrets: {} })
    expect(JSON.parse(ipfsManifest(['/a'])).integrations).toEqual([IPFS_NODE_DECLARATION, IPFS_DECLARATION, IPFS_TUNNEL_DECLARATION, IPFS_PINNING_DECLARATION])
  })

  it('is drawn with the IPFS cube, the file core carries as its mark, so the node\'s row shows a mark and not the letter tile', () => {
    expect(IPFS_NODE_DECLARATION.icon).toBe(IPFS_ICON)
    // The reader's rows (Orivon's IPFS node, the gateways) stand in the load order, which draws each row with its integration's picture: the reader names the same file.
    expect(IPFS_DECLARATION.icon).toBe(IPFS_ICON)
    expect(IPFS_TUNNEL_DECLARATION.icon).toBe(IPFS_ICON)
    expect(IPFS_PINNING_DECLARATION.icon).toBe(IPFS_ICON)
    expect(readFileSync(`src/packages/ipfs/${IPFS_ICON}`).equals(readFileSync('src/renderer/assets/integrations/ipfs.svg'))).toBe(true)
  })

  it('assembles into a site named orivon.ipfs that carries the pages, its picture, every script and every file of the node build, and lists the node to add', async () => {
    const { directory, pins } = pinned(['ipfs-node.js', 'ipfs-node.core.wasm', 'LICENSE-MIT'])
    const built = await assemblePacket(listing, createPacket(() => directory, pins), scripts)
    expect(built.store).toBe('ipfs')
    expect(built.site.ids).toEqual([IPFS_NODE_DECLARATION_ID, IPFS_DECLARATION_ID, IPFS_TUNNEL_DECLARATION_ID, IPFS_PINNING_DECLARATION_ID])
    expect([...built.files.keys()].sort()).toEqual(['/.well-known/orivon.json', `/${IPFS_ICON}`, `/${NODE_ENTRY}`, `/${READER_ENTRY}`, `/${TUNNEL_ENTRY}`, `/${PINNING_ENTRY}`, `/${IPFS_GUI}`, NODE_SCRIPT_PATH, STORAGE_WORKER_PATH, READER_SCRIPT_PATH, TUNNEL_SCRIPT_PATH, PINNING_SCRIPT_PATH, IPFS_GUI_SCRIPT_PATH, ...pins.map((pin) => `/${pin.name}`)].sort())
    const manifest = JSON.parse(new TextDecoder().decode(built.files.get('/.well-known/orivon.json'))) as { id: string, entry: string, package: { gui: string }, integrations: Array<{ id: string, entry: string }> }
    expect(manifest).toMatchObject({ id: IPFS_APP_ID, entry: NODE_ENTRY, package: { gui: IPFS_GUI } })
    expect(manifest.integrations.map((each) => each.entry)).toEqual([NODE_ENTRY, READER_ENTRY, TUNNEL_ENTRY, PINNING_ENTRY])
  })

  it('hashes to another bundle when a file of the node changes, and carries the bytes it read', async () => {
    const first = pinned(['ipfs-node.js'])
    const second = pinned(['ipfs-node.js'])
    writeFileSync(join(second.directory, 'ipfs-node.js'), 'other')
    const one = await assemblePacket(listing, createPacket(() => first.directory, first.pins), scripts)
    expect(new TextDecoder().decode(one.files.get('/ipfs-node.js'))).toBe('the bytes of ipfs-node.js')
    expect(() => nodeFiles(second.directory, second.pins)).toThrow(/is not the file the build pins/)
  })

  it('says where to fetch the node when a file is missing, and reads its files only when asked', () => {
    const { directory, pins } = pinned(['ipfs-node.js'])
    const absent = [...pins, { name: 'ipfs-node.core.wasm', bytes: 1, sha256: 'a'.repeat(64) }]
    expect(() => nodeFiles(directory, absent)).toThrow(/ipfs-node\.core\.wasm is not in .*fetch-local-nodes\.mjs.*ORIVON_IPFS_NODE_DIR/)
    expect(() => createPacket(() => directory, absent)).not.toThrow()
    expect(Object.keys(packet)).toEqual(['pages', 'scripts', 'manifest'])
  })

  it('takes the folder the environment names, else the build\'s own', () => {
    expect(nodeFilesDirectory({ ORIVON_IPFS_NODE_DIR: '/somewhere' })).toBe('/somewhere')
    expect(nodeFilesDirectory({})).toMatch(/resources[\\/]ipfs-node$/)
  })

  it('pins the files its page loads, and the two the page needs are among them', () => {
    const names = NODE_PINS.files.map((pin) => pin.name)
    expect(names).toContain('ipfs-node.js')
    expect(names.some((name) => name.endsWith('.core.wasm'))).toBe(true)
  })
})
