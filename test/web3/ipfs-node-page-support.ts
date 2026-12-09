// What the specs that run the IPFS node as the page of its integration share. The page holds the node's API port from the browser's start and runs the node at the first
// connection it accepts, so a spec reaches the node as the browser does: a request to that port. The node is no process of its own: its sockets are the browser's and its files
// are the page's, so what a spec reads of "the node" is read of the browser's process (sockets) or of the page's renderer (memory), and what it asks of the node's principal it asks
// of that page.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { hostPartition } from '../../src/main/integration-host/host-partition.js'
import { IPFS_NODE_DECLARATION_ID, NODE_API_PORT } from '../../src/packages/ipfs/node/declaration.js'
import { SETTINGS_CHANNEL } from '../../src/packages/ipfs/node-settings-channel.js'
import type { NodeSetting } from '../../src/main/announce/node-settings-hook.js'
import { seam, seamRaw } from '../integrations/channel-support.js'
import { waitForAddressBarStable } from '../support/e2e-helpers.js'
import { launchElectron } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { IPFS_NODE_ORIGIN } from './local-node-route-support.js'

/** The node's API, as the verifier host and a spec reach it. */
export const NODE_API = `http://127.0.0.1:${String(NODE_API_PORT)}`

/** The principal of the IPFS node's integration. */
export const NODE_PRINCIPAL = integrationPrincipal(IPFS_NODE_ORIGIN, IPFS_NODE_DECLARATION_ID) ?? ''

interface HostFacts { readonly url: string, readonly pid: number, readonly storagePath: string | null }

/** The page that runs the node, as the test build's hosting seam lists it, or undefined while it is not running. */
async function nodeHost (app: ElectronApplication): Promise<HostFacts | undefined> {
  const session = (hostPartition(IPFS_NODE_ORIGIN, IPFS_NODE_DECLARATION_ID) ?? '').replace(/^persist:/, '')
  const hosts = await seamRaw<HostFacts[]>(app, 'hosts').catch(() => [] as HostFacts[])
  return session === '' ? undefined : hosts.find((host) => host.storagePath?.endsWith(session) === true)
}

/** Whether the node's page runs: the package's page is a background one, started with the browser, and is started here when it is not. It runs once it is live and the hosting seam lists its page, which is where a spec asks it. */
export async function nodePageRuns (app: ElectronApplication, withinMs = 60_000): Promise<boolean> {
  const listed = async (): Promise<boolean> => (await seamRaw<string[]>(app, 'live').catch(() => [] as string[])).includes(NODE_PRINCIPAL) && await nodeHost(app) !== undefined
  if (await waitFor(listed, withinMs / 2)) return true
  const started = await seam<{ ok: boolean }>(app, 'start', NODE_PRINCIPAL)
  return started.ok && await waitFor(listed, withinMs / 2)
}

/**
 * Runs `expression` in the node's own page, which is the node's principal asking: the call is made with the grants the package's declaration lists and no others. The expression
 * answers plain data (a promise is awaited), and settles its own errors, so a refusal is read by its code.
 */
export async function askNodePage<T> (app: ElectronApplication, expression: string): Promise<T> {
  const host = await nodeHost(app)
  if (host === undefined) throw new Error('the IPFS node\'s page is not running')
  return await app.evaluate(async ({ webContents }, [url, code]) => {
    const contents = webContents.getAllWebContents().find((candidate) => !candidate.isDestroyed() && candidate.getURL() === url)
    if (contents === undefined) throw new Error('the IPFS node\'s page has no web contents')
    return await contents.executeJavaScript(code)
  }, [host.url, expression] as const) as T
}

/**
 * Changes a setting of the node's package where the person does: on the node's page, which keeps it in its own storage and tells the browser's announcer at each change and at each start. The browser's
 * announcer is then told the value at once as well, so a spec that reads it straight away finds it; a browser started again on the profile reads what the page kept. False when the page did not take the value.
 */
export async function setNodeSetting (app: ElectronApplication, setting: NodeSetting, value: unknown): Promise<boolean> {
  const answer = await askNodePage<{ readonly ok: boolean }>(app, `new Promise((resolve) => {
    const id = 'spec-' + Math.random().toString(36).slice(2)
    const asker = new BroadcastChannel(${JSON.stringify(SETTINGS_CHANNEL)})
    const done = (ok) => { asker.close(); resolve({ ok }) }
    asker.onmessage = (event) => { if (event.data && event.data.id === id) done(event.data.ok === true) }
    asker.postMessage({ id, type: 'set', setting: ${JSON.stringify(setting)}, value: ${JSON.stringify(value)} })
    setTimeout(() => { done(false) }, 15000)
  })`)
  if (!answer.ok) return false
  return await app.evaluate((_electron, [name, v]) => (globalThis as unknown as { __orivonDevAnnouncer: { setNodeSetting: (name: string, v: unknown) => boolean } }).__orivonDevAnnouncer.setNodeSetting(name as string, v), [setting, value] as const)
}

/** One request of the node's principal for a socket or a lookup through `orivonIntegration.net`, answered as `{ ok }` or `{ ok: false, code }`; a socket that opened is closed again. */
export async function netCall (app: ElectronApplication, call: string): Promise<{ readonly ok: boolean, readonly code?: string, readonly value?: unknown }> {
  return await askNodePage(app, `(async () => { const net = window.orivonIntegration.net; try { const value = await net.${call}; if (value && typeof value.close === 'function') await value.close(); return { ok: true, value: Array.isArray(value) ? value : undefined } } catch (error) { return { ok: false, code: typeof error?.code === 'string' ? error.code : String(error?.name) } } })()`)
}

/** The working set, in megabytes, of the process that renders the node's page: the node's memory, since the component runs in it. Undefined while the page is not running. */
export async function nodeMemoryMb (app: ElectronApplication): Promise<number | undefined> {
  const host = await nodeHost(app)
  if (host === undefined) return undefined
  const kilobytes = await app.evaluate(({ app: electronApp }, pid) => electronApp.getAppMetrics().find((metric) => metric.pid === pid)?.memory.workingSetSize, host.pid)
  return kilobytes === undefined ? undefined : Math.round(kilobytes / 1024)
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

/**
 * The shell launched on the real network: no host-resolver rule blackholes names, which is what the node's lookups (the browser's resolver, for a node that is not on a tunnel)
 * and the tabs it serves need. The specs that name a fixture use `launchShell`, which blackholes every name but loopback.
 */
export async function launchOnNetwork (options: Parameters<typeof launchElectron>[0] = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const app = await launchElectron({ appPath: '.', ...options })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  const chrome = findChrome(app)
  await waitForAddressBarStable(chrome)
  return { app, chrome }
}
