// A Swarm node for a spec, as the browser reaches one: the Swarm package's reader reads `localhost:` at `SWARM_API_PORT` (the port the package's declaration lists for its node, never Bee's default 1633), so a spec starts the gateway fixture
// there and lists a fixture packet in place of the package. The fixture packet is the package as the build makes it, the declaration, the reader's page and its script and the package's own page and its script
// included, with one difference: its node page runs no node (`swarm-fixture-node-host.ts`: the package's own verifying `get`, ready at once, and the package's own answers to its page). Every chunk the reader
// checks is the real one's check, over the fixture's bytes.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { startSwarmFixture } from '../apps/swarm-gateway/gateway.mjs'
import { assemblePacket } from '../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { pageScript } from '../../scripts/build/bundles/page-script.js'
import { SWARM_API_PORT, SWARM_GUI, SWARM_ICON, SWARM_NODE_ENTRY, SWARM_NODE_SCRIPT_PATH, SWARM_READER_ENTRY, SWARM_READER_SCRIPT_PATH, swarmManifest } from '../../src/packages/swarm/integration/declaration.js'
import { SWARM_GUI_PAGE } from '../../src/packages/swarm/gui/page.js'
import { SWARM_GUI_SCRIPT_PATH } from '../../src/packages/swarm/gui/paths.js'
import { SWARM_NODE_PAGE, SWARM_READER_PAGE } from '../../src/packages/swarm/integration/pages.js'
import { SWARM_PACKET } from '../../src/packages/swarm/listing.js'
import { writeListing } from '../integrations/preinstalled-support.js'
import type { Listing } from '../integrations/preinstalled-support.js'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** The port the fixture node listens on: the one the package's declaration lists, which its reader reads. */
export const SWARM_FIXTURE_PORT = SWARM_API_PORT

type Options = NonNullable<Parameters<typeof startSwarmFixture>[0]>

/** The gateway fixture at the port the package's reader reads. One runs at a time, as the only node there is on this computer. */
export async function startSwarmNode (options: Options = {}): ReturnType<typeof startSwarmFixture> {
  return await startSwarmFixture({ ...options, port: SWARM_FIXTURE_PORT })
}

let built: Promise<BuiltPacket> | undefined

/** The fixture packet, made once for the run: the package's files with its node's page and script replaced by the fixture's. */
function fixturePacket (): Promise<BuiltPacket> {
  built ??= (async () => {
    const scripts = {
      [SWARM_NODE_SCRIPT_PATH]: await pageScript(ROOT, 'test/support/swarm-fixture-node-host.ts', 'orivonPacket'),
      [SWARM_READER_SCRIPT_PATH]: await pageScript(ROOT, 'src/packages/swarm/reader/host.ts', 'orivonPacket'),
      [SWARM_GUI_SCRIPT_PATH]: await pageScript(ROOT, 'src/packages/swarm/gui/gui.ts', 'orivonPacket')
    }
    // The declaration names the package's picture, so the packet that carries it carries the file: an install refuses a declared icon the packet lacks.
    const picture = { [`/${SWARM_ICON}`]: new Uint8Array(readFileSync(join(ROOT, 'src/packages/swarm', SWARM_ICON))) }
    return await assemblePacket(SWARM_PACKET, { pages: { [`/${SWARM_NODE_ENTRY}`]: SWARM_NODE_PAGE, [`/${SWARM_READER_ENTRY}`]: SWARM_READER_PAGE, [`/${SWARM_GUI}`]: SWARM_GUI_PAGE }, scripts: {}, manifest: swarmManifest }, scripts, picture)
  })()
  return built
}

/** The listing a launch is given so the fixture packet takes the Swarm package's place, with the fixture node as the node of the run, and every other packet of the build is added as it is: spread `env` into the launch and call `dispose` after it. */
export async function listSwarmNode (): Promise<Listing & { readonly env: { readonly ORIVON_TEST_SWARM_NODE: string } }> {
  const { site, files } = await fixturePacket()
  const listing = writeListing([], undefined, [{ site, files }])
  return { ...listing, env: { ...listing.env, ORIVON_TEST_SWARM_NODE: `http://127.0.0.1:${String(SWARM_FIXTURE_PORT)}` } }
}

/** How many chunks the Swarm reader's page has kept in its own storage for each space (the first element of a row's key); none while the page or its database is not there. */
export async function keptChunksBySpace (running: ElectronApplication): Promise<Record<string, number>> {
  return await running.evaluate(async ({ webContents }, entry) => {
    const reader = webContents.getAllWebContents().find((contents) => contents.getURL().includes(`/${entry}`))
    if (reader === undefined) return {}
    return await reader.executeJavaScript(`(async () => {
      if (!(await indexedDB.databases()).some((database) => database.name === 'swarm-kept')) return {}
      const database = await new Promise((resolve, reject) => { const opening = indexedDB.open('swarm-kept'); opening.onsuccess = () => resolve(opening.result); opening.onerror = () => reject(opening.error) })
      try {
        if (!database.objectStoreNames.contains('chunks')) return {}
        const keys = await new Promise((resolve, reject) => { const reading = database.transaction('chunks').objectStore('chunks').getAllKeys(); reading.onsuccess = () => resolve(reading.result); reading.onerror = () => reject(reading.error) })
        const counts = {}
        for (const key of keys) counts[key[0]] = (counts[key[0]] ?? 0) + 1
        return counts
      } finally { database.close() }
    })()`) as Record<string, number>
  }, SWARM_READER_ENTRY).catch(() => ({}))
}

/** How many chunks the Swarm reader's page has kept in its own storage in all; 0 while the page or its database is not there. */
export async function keptChunks (running: ElectronApplication): Promise<number> {
  return Object.values(await keptChunksBySpace(running)).reduce((total, rows) => total + rows, 0)
}

/** Moves the clock of the fixture node's page on by `ms` more, as if that time had passed: an upload the stand-in node holds is shown as waiting once it has gone on far longer than a folder of its size should take. */
export async function skewFixtureNodeClock (running: ElectronApplication, ms: number): Promise<void> {
  await running.evaluate(async ({ webContents }, [entry, by]) => {
    const node = webContents.getAllWebContents().find((contents) => contents.getURL().includes(`/${entry}`))
    if (node === undefined) throw new Error('the fixture node page is not running')
    await node.executeJavaScript(`window.__orivonFixtureSkewMs = (window.__orivonFixtureSkewMs ?? 0) + ${String(by)}`)
  }, [SWARM_NODE_ENTRY, ms] as const)
}
