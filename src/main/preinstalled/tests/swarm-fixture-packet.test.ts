// The fixture Swarm packet the specs list in place of the package (`test/support/swarm-fixture.ts`): it is the package's own site, the declaration, the reader's page and script and the package's own page and script included, whose node page runs no
// node, and a test build that is handed it adds it where the package would be and adds every other packet as it is.
import { readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { listSwarmNode } from '../../../../test/support/swarm-fixture.ts'
import { PREINSTALLED_PACKETS } from '../../../packages/preinstalled.js'
import { SWARM_API_PORT, SWARM_NODE_DECLARATION, SWARM_NODE_ID, SWARM_READER_ID } from '../../../packages/swarm/integration/declaration.js'
import { SWARM_PACKET } from '../../../packages/swarm/listing.js'
import { checkSnapshot } from '../snapshot.js'

const made: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true })
})

describe('the fixture Swarm packet', () => {
  it('is listed where the package is, with the package\'s ids and its reader at the port its declaration lists, and runs no node', { timeout: 120_000 }, async () => {
    const listing = await listSwarmNode()
    made.push(dirname(listing.env.ORIVON_TEST_PREINSTALLED_SITES))
    vi.resetModules()
    vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    const seamed = await import('../listed.js')
    const { packets, sites } = seamed.listedSites({ ORIVON_TEST_PREINSTALLED_SITES: listing.env.ORIVON_TEST_PREINSTALLED_SITES })
    // Every packet of the build stays, in its order, and the fixture takes the package's place.
    expect(packets.map((each) => each.site.folder)).toEqual(PREINSTALLED_PACKETS.map((each) => each.name))
    expect(sites).toEqual([])
    const fixture = packets.find((each) => each.site.folder === SWARM_PACKET.name)
    expect(fixture?.site).toMatchObject({ address: SWARM_PACKET.address, ids: SWARM_PACKET.ids, publisher: SWARM_PACKET.publisher })
    const files = await checkSnapshot(fixture!.site, await fixture!.read!())
    const text = (path: string): string => new TextDecoder().decode(files.get(path))
    // The picture is the package's too: the declaration names it, and an install refuses a packet that lacks a file its declaration names.
    expect([...files.keys()].sort()).toEqual(['/.well-known/orivon.json', '/gui.html', '/gui.js', '/icon.png', '/node.html', '/node.js', '/reader.html', '/reader.js'])
    // The declarations are the package's: the node's page declares the ports, the reader reads the node's.
    const declared = (JSON.parse(text('/.well-known/orivon.json')) as { integrations: Array<{ id: string }> }).integrations.map((each) => each.id)
    expect(declared).toEqual([SWARM_NODE_ID, SWARM_READER_ID])
    expect(text('/reader.js')).toContain('localhost:')
    expect(text('/reader.js')).toContain(String(SWARM_API_PORT))
    // The node's page is the package's `get` and `feedGet` over its verifying reader and nothing that starts a node: it provides every code the declaration lists, since a code it leaves out fails the install check.
    for (const code of SWARM_NODE_DECLARATION.codes) expect(text('/node.js'), code).toContain(code)
    // It carries an earlier node's files as the package's page does, so it may open a carried keystore to check its password, and never starts a
    // node: no WASI component, no node configuration, no key made or sealed.
    expect(text('/node.js')).not.toMatch(/wasi|swarm-node\.json|ensureKeystore|sealKey/i)
    // The package's own page is the package's, and the node's page answers it over the channel the two share.
    expect(text('/gui.html')).toContain('<script src="/gui.js"></script>')
    expect(text('/gui.js')).toContain('orivon-swarm-page')
    expect(text('/node.js')).toContain('orivon-swarm-page')
    expect(JSON.parse(readFileSync(listing.env.ORIVON_TEST_PREINSTALLED_SITES, 'utf8')) as object).toHaveProperty('swap')
    listing.dispose()
  })
})
