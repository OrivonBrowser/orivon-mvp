// What a spec of the Web3sites section shares: sites kept offline (Web3sites published to the fixture gateway, each
// visited and allowed on its first visit the way a person does it), sites made with the test seam's grant, and the
// Settings page opened onto a path.
import { existsSync } from 'node:fs'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { installFiles } from '../app-loading/built-site-support.js'
import { pinPath } from '../web3/first-visit-support.js'
import { runCommand } from './auth-support.js'
import { clickAddressBarRetrying } from './e2e-helpers.js'
import { answerQuestion, waitQuestion } from './question-support.js'
import { waitFor } from './smoke-helpers.mjs'
import type { DevGrantRequest } from '../../src/main/dev/dev-grant.js'
import type { Grant, Manifest } from '../../src/contracts/index.js'
import { ipfsGatewayEnv } from './ipfs-gateway-names.js'

/** The files of a Web3site with this name and version. By default it asks for a folder of its own, so a first visit asks and, once allowed, keeps it offline; a site that declares `{}` asks for nothing and is kept at once. */
export function keptSiteFiles (id: string, name: string, version: string, capabilities: Record<string, unknown> = { fs: { quotaBytes: 1_048_576 } }): Record<string, string> {
  return {
    'index.html': `<!doctype html><meta charset="utf-8"><title>${name}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${name}<script src="app.js"></script></body>`,
    'app.js': 'document.body.dataset.app = "ran"',
    '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id, name, version, entry: 'index.html', assets: ['app.js'], capabilities })
  }
}

/**
 * Visits `ipfs://<root>` in a new tab, allows everything it asks for and waits until its bundle is kept offline.
 * `asks: false` is for a site that declares no capability: no question is put, and the wait is for the kept bundle alone.
 */
export async function keepOffline (app: ElectronApplication, chrome: Page, userData: string, root: string, options: { asks?: boolean } = {}): Promise<void> {
  const asks = options.asks !== false
  await runCommand(chrome, 'tab.new')
  await clickAddressBarRetrying(chrome, `ipfs://${root}`)
  if (asks) {
    await waitQuestion(app, 60_000)
    await answerQuestion(app, 'Grant all')
  }
  expect(await waitFor(() => existsSync(pinPath(userData, `https://${root}.ipfs.orivon`)), 60_000)).toBe(true)
  if (!asks) expect(app.windows().filter((page) => page.url().includes('overlay=question') && !page.isClosed())).toEqual([])
}

/**
 * Keeps a Web3site offline with no network and no question, as a first visit that is allowed leaves it: its files are pinned under `origin` from their own bytes and the record says when,
 * the origin is registered for serving, and each capability its manifest declares is granted (a site that declares none is kept with no grant). `files` are named as `keptSiteFiles` names them.
 */
export async function keepSiteOffline (app: ElectronApplication, origin: string, files: Record<string, string>): Promise<void> {
  const bytes = new Map(Object.entries(files).map(([path, text]) => [`/${path}`, new TextEncoder().encode(text)] as const))
  const kept = await installFiles(app, origin, bytes, Date.now())
  if (!kept.pinned || !kept.registered || !kept.granted) throw new Error(`${origin} was not kept offline: ${JSON.stringify(kept)} (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)`)
}

/** The environment of a launch that reaches the fixture gateway (started with `startNamedGateway`) as the reader does, under the names its declaration lists. */
export const gatewayEnv = (gatewayUrl: string): Record<string, string> => ({ ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gatewayUrl) })

/** Starts the verifier host the gateway's names are answered by, and returns the profile folder. */
export async function startVerifierHost (app: ElectronApplication): Promise<string> {
  const listening = await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 30_000)
  if (!listening) throw new Error('the verifier host never reported listening')
  return await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
}

/** The manifest of a site made with the test seam's grant: one declared permission, to connect to a loopback port. */
export const manifestOf = (id: string, name: string): Manifest => ({
  orivonApiVersion: 0,
  id,
  name,
  version: '1.0.0',
  entry: 'index.html',
  assets: [],
  capabilities: { net: { tcp: { connect: ['127.0.0.1:9'] } } }
})

/** The seam's request for the permission `manifestOf` declares. */
export const grantRequest = (origin: string, manifest: Manifest): DevGrantRequest => ({ origin, manifest, capability: 'tcp.connect', patterns: ['127.0.0.1:9'] })

/** Grants through the dev-only seam every spec that needs a real grant uses, never through the Settings page. */
export async function devGrant (app: ElectronApplication, request: DevGrantRequest): Promise<Grant> {
  return await app.evaluate(async (_electron, req: DevGrantRequest) => {
    const hook = (globalThis as unknown as { __orivonDevGrant?: (r: DevGrantRequest) => Promise<Grant> }).__orivonDevGrant
    if (typeof hook !== 'function') throw new Error('the dev-grant hook is not installed in this build')
    return await hook(req)
  }, request)
}

/** Opens `orivon://settings` at `path` from the chrome and returns the settings page, drawn. */
export async function openSettings (app: ElectronApplication, chrome: Page, path: string): Promise<Page> {
  await chrome.evaluate((at) => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', at) }, path)
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings')))).toBe(true)
  const page = app.windows().find((w) => w.url().startsWith('orivon://settings')) as Page
  await page.waitForLoadState('load')
  await page.waitForSelector('.layout')
  return page
}
