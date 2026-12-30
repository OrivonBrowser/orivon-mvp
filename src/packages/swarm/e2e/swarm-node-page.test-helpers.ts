// What the live specs of the Swarm node share. The node is the page of the Swarm package: the page holds the node's API port from the browser's start and runs the node at the first
// connection it accepts, so a spec reaches the node as the browser does, by a request to that port. The node is no process of its own: its sockets are the browser's and its files are the
// page's, so what a spec reads of "the node" it reads of that page (its storage, what it asks of the browser) or of the renderer that holds it (its memory).
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { launchElectron } from '../../../../test/support/launch-electron.mjs'
import { drawnPage, openPackagePage } from '../../../../test/support/package-gui-support.js'
import { waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { SWARM_API_PORT, SWARM_GUI, SWARM_NODE_ENTRY, SWARM_NODE_ID } from '../integration/declaration.js'
import { SWARM_PACKET } from '../listing.js'
import { peerCountOf } from '../node/readiness.js'

/** The node's API, as the Swarm package's reader and a spec reach it. */
export const NODE_API = `http://127.0.0.1:${String(SWARM_API_PORT)}`

/** The manifest chunk of a published Swarm site: the chunk the live specs ask the network for, and the address that makes the browser start its node. */
export const CHUNK = '03b80b08353b288c08b161fcf0e904eff3001c88006bcc7087290929197eb69f'

/** The package's own page, which the Swarm node's declaration draws over the package page of `orivon.swarm`. */
export const SWARM_GUI_URL = `${originOf(SWARM_PACKET)}/${SWARM_GUI}`

/** Opens the package page of the Swarm package and returns its own page, drawn: the storage, the uploads and the node of the person's own. */
export async function openSwarmPage (app: ElectronApplication, chrome: Page): Promise<Page> {
  await openPackagePage(app, chrome, 'orivon.swarm')
  if (!await waitFor(() => drawnPage(app, SWARM_GUI_URL) !== undefined, 60_000)) throw new Error(`the Swarm package's page was not drawn at ${SWARM_GUI_URL}`)
  return drawnPage(app, SWARM_GUI_URL) as Page
}

/** Asks the browser for the node's page, ended first when `anew`, and waits for its word that the page runs and has said what it provides. */
async function startNodePage (app: ElectronApplication, anew: boolean): Promise<void> {
  const started = await app.evaluate(async (_electron, [principal, end]) => {
    const seam = (globalThis as unknown as { __orivonDevIntegrationHosting?: { end: (principal: string) => Promise<void>, start: (principal: string) => Promise<{ ok: boolean, reason?: string }> } }).__orivonDevIntegrationHosting
    if (seam === undefined) return { ok: false, reason: 'the hosting hook is missing: run this against the e2e build (node scripts/build/build-e2e.mjs)' }
    if (end) await seam.end(principal)
    return await seam.start(principal)
  }, [`integration:${originOf(SWARM_PACKET)}#${SWARM_NODE_ID}`, anew] as const)
  expect(started, 'the node\'s page runs').toEqual({ ok: true })
}

/** Waits until the node's page runs: it starts with the browser, beside the spec, and a page's `orivon.use` answers before it is up. */
export const nodePageRuns = async (app: ElectronApplication): Promise<void> => { await startNodePage(app, false) }

/**
 * Starts the node's page anew, as the next start of the browser does. What the page is lent as it starts is what the browser knows of the sites at that moment; a site over plain http is written nowhere, so a spec that
 * needs it known registers it first and then starts the page again.
 */
export const restartNodePage = async (app: ElectronApplication): Promise<void> => { await startNodePage(app, true) }

/** The address the node's page is served at. */
const NODE_PAGE_URL = `https://${SWARM_PACKET.address}/${SWARM_NODE_ENTRY}`

/**
 * The shell on the real network: no host-resolver rule blackholes names, which is what the node's lookups (the browser's resolver) need, and nothing answers for the packages' providers,
 * so the build is an ordinary one. `ORIVON_SWARM_NODE_DIR` is handed on when the run names a build of the node that is not yet pinned.
 */
export async function launchOnNetwork (options: Parameters<typeof launchElectron>[0] = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const nodeDir = process.env['ORIVON_SWARM_NODE_DIR']
  const app = await launchElectron({
    appPath: '.',
    ...options,
    env: { ORIVON_TEST_PROVIDER_ANSWERS: 'off', ...(nodeDir === undefined ? {} : { ORIVON_SWARM_NODE_DIR: nodeDir }), ...options.env }
  })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  const chrome = findChrome(app)
  await waitForAddressBarStable(chrome)
  return { app, chrome }
}

/** `/health` of the node, or undefined when it does not answer. The first connection to the port is what starts the node, so asking for it starts it. */
export async function nodeAnswers (timeoutMs = 5_000): Promise<Response | undefined> {
  try {
    const response = await fetch(`${NODE_API}/health`, { signal: AbortSignal.timeout(timeoutMs) })
    return response.ok ? response : undefined
  } catch {
    return undefined
  }
}

/** Whether the node answers within `readyByMs`. */
export async function nodeIsReady (readyByMs: number): Promise<boolean> {
  return await waitFor(async () => await nodeAnswers() !== undefined, readyByMs)
}

/** How many peers the node lists, or -1 while it does not answer. */
export async function peersOf (): Promise<number> {
  try {
    const response = await fetch(`${NODE_API}/peers`, { signal: AbortSignal.timeout(5_000) })
    return response.ok ? peerCountOf(await response.json()) ?? -1 : -1
  } catch {
    return -1
  }
}

/** Runs `script` in the node's own page, where its principal asks and its storage is: the script answers plain data (a promise is awaited). Undefined while the page is not running. */
export async function inNodePage<T> (app: ElectronApplication, script: string): Promise<T | undefined> {
  return await app.evaluate(async ({ webContents }, [url, code]) => {
    const contents = webContents.getAllWebContents().find((candidate) => !candidate.isDestroyed() && candidate.getURL() === url)
    return contents === undefined ? undefined : await contents.executeJavaScript(code) as unknown
  }, [NODE_PAGE_URL, script] as const) as T | undefined
}

/** The working set, in megabytes, of the process that renders the node's page: the node's memory, since the component runs in it. Undefined while the page is not running. */
export async function nodeMemoryMb (app: ElectronApplication): Promise<number | undefined> {
  const kilobytes = await app.evaluate(({ app: electronApp, webContents }, url) => {
    const contents = webContents.getAllWebContents().find((candidate) => !candidate.isDestroyed() && candidate.getURL() === url)
    if (contents === undefined) return undefined
    const pid = contents.getOSProcessId()
    return electronApp.getAppMetrics().find((metric) => metric.pid === pid)?.memory.workingSetSize
  }, NODE_PAGE_URL)
  return kilobytes === undefined ? undefined : Math.round(kilobytes / 1024)
}
