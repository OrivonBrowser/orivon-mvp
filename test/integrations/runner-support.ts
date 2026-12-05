// What the specs of the node runner share: a site that offers the node of test/apps/integrations/runner-node/, a launch that installs
// it and opens its page in the Integrations page, and the reads of the sheet and the panel it opens.
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { HostFacts } from '../../src/main/dev/dev-integration-install.js'
import { openIntegrations, pressRowMenu } from '../support/integrations-page-support.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { ECHO_NET_CODE, ECHO_NET_SITE, echoNetIntegrations, echoNetSiteFiles } from '../apps/integrations/echo-net-component/site.mjs'
import { runnerNodeSiteFiles } from '../apps/integrations/runner-node/site.mjs'
import { seam } from './channel-support.js'

export const NODE_NAME = 'Chain node'
/** The code the runner site's node answers: the Nodes page draws the providers of one code at a time, so a spec opens it at the node's own. */
const NODE_CODE = 'ETH_NET_0_1_READONLY'
/** The component node of the echo site, which asks for Background execution and has no page. */
export const COMPONENT_NODE_NAME = 'Echo node'
export const COMPONENT_ORIGIN = `https://${ECHO_NET_SITE}`

export interface RunnerRun {
  readonly app: ElectronApplication
  readonly chrome: Page
  readonly rig: Rig
  /** The address the node's site is served from: a node of Ethereum cannot be served from a `.eth` name, which is read through a node. */
  readonly origin: string
  /** The address of the runner page the node's site offers. */
  readonly url: string
  /** The node's principal. */
  readonly node: string
  /** The Integrations tab on the integration's own page, its runner not yet opened. */
  openEntry: () => Promise<Page>
  /** The name the node has in the Integrations tab. */
  readonly nodeName: string
  close: () => Promise<void>
}

/** The page a window of `app` shows at an address that starts with `prefix`. */
export const pageAt = (app: ElectronApplication, prefix: string): Page | undefined => app.windows().find((window) => window.url().startsWith(prefix))

/** Launches the shell on a site that offers the node with its runner, installs the node and leaves its host stopped. */
export async function launchRunnerSite (options: { readonly scheme?: 'light' | 'dark', readonly runner?: string | null, readonly component?: boolean } = {}): Promise<RunnerRun> {
  const component = options.component === true
  const nodeName = component ? COMPONENT_NODE_NAME : NODE_NAME
  // A component whose glue names `wasi:sockets` is installed only when its declaration declares a socket kind. This one declares a connection to a port nothing listens on and the spec grants none, so the node holds the network's door and reaches nothing.
  const capabilities = { net: { tcp: { connect: ['127.0.0.1:9'] } } }
  const files = component
    ? echoNetSiteFiles({ integrations: echoNetIntegrations('node', capabilities).map((each) => (each as { id: string }).id === 'echo' ? { ...each, background: true } : each) })
    : runnerNodeSiteFiles(options.runner === undefined ? {} : { runner: options.runner })
  const rig = await startRig({ v1: await withDeclaredTree(files) }, {})
  const origin = component ? COMPONENT_ORIGIN : `https://${rig.gateway.roots['v1']!}.ipfs.orivon`
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: component ? { [ECHO_NET_SITE]: 'v1' } : {}, owners: component ? ownedByPublisher(ECHO_NET_SITE) : {}, ...(options.scheme === undefined ? {} : { scheme: options.scheme }) })
    await devGrant(app, grantRequest(origin, manifestOf('app.orivon.integrations.runner', 'Runner site')))
    const installed = await seam<{ outcome: string }>(app, 'install', `${origin}/`, component ? ['echo-standard', 'echo'] : ['node'])
    if (installed.outcome !== 'installed') throw new Error(`the node was not installed: ${JSON.stringify(installed)}`)
  } catch (error) {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    throw error
  }
  const running = app
  const chrome = findChrome(running)
  return {
    app: running,
    chrome,
    rig,
    origin,
    url: `${origin}/runner.html`,
    node: integrationPrincipal(origin, component ? 'echo' : 'node') ?? '',
    nodeName,
    openEntry: async () => {
      const page = await openIntegrations(running, chrome, `/type/network-node?code=${encodeURIComponent(component ? ECHO_NET_CODE : NODE_CODE)}`)
      const row = page.locator('.irow', { hasText: nodeName })
      await pressRowMenu(row)
      await page.locator('.row-menu .row-menu-item', { hasText: 'Details' }).click()
      await page.waitForSelector('.entry-head')
      return page
    },
    close: async () => {
      await closeElectron(running)
      await rig.close()
    }
  }
}

/** The id the registry gives the integration whose page `entry` shows, which the address carries. */
export const entryIdOf = (entry: Page): string => decodeURIComponent(new URL(entry.url()).pathname.split('/').pop() ?? '')

/** What the integrations domain answers to `body`, asked from `page`. */
export async function askDomain (page: Page, body: object): Promise<unknown> {
  return await page.evaluate(async (command) => await (window as unknown as { orivonInternal: { request: (domain: string, body: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', command), body)
}

/** Presses Open node runner on the integration's page and returns the panel's page once it has the runner loaded. */
export async function openRunner (run: RunnerRun, entry: Page): Promise<Page> {
  await entry.locator('#section-runner').getByRole('button', { name: 'Open node runner' }).click()
  if (!await waitFor(() => pageAt(run.app, run.url) !== undefined, 20_000)) throw new Error('the runner page never opened')
  const panel = pageAt(run.app, run.url) as Page
  await panel.waitForLoadState('load')
  return panel
}

/** Where the panel at `url` sits in the first window's content, whether it is shown, and the size of that content; null when no such view is attached. */
export async function panelPlace (app: ElectronApplication, url: string): Promise<{ x: number, y: number, width: number, height: number, visible: boolean, contentWidth: number, contentHeight: number } | null> {
  return await app.evaluate(({ BaseWindow }, address) => {
    const win = BaseWindow.getAllWindows()[0]
    if (win === undefined) return null
    const [contentWidth = 0, contentHeight = 0] = win.getContentSize()
    for (const child of win.contentView.children) {
      const contents = (child as unknown as { webContents?: { getURL: () => string } }).webContents
      if (contents?.getURL() === address) return { ...child.getBounds(), visible: (child as unknown as { getVisible: () => boolean }).getVisible(), contentWidth, contentHeight }
    }
    return null
  }, url)
}

/** The sheet the browser draws around the panel. */
export const sheetOf = (app: ElectronApplication): Page | undefined => app.windows().find((window) => window.url().includes('overlay=node-runner-sheet'))

/** What the panel has drawn of the node: the words the page shows. */
export async function drawn (panel: Page): Promise<Record<'state' | 'percent' | 'blocks' | 'peers' | 'disk' | 'limit' | 'toggle', string>> {
  const text = async (selector: string): Promise<string> => (await panel.locator(selector).textContent()) ?? ''
  return {
    state: await text('#state'),
    percent: await text('#sync-percent'),
    blocks: await text('#sync-blocks'),
    peers: await text('#peers'),
    disk: await text('#disk'),
    limit: await text('#disk-limit'),
    toggle: await text('#toggle')
  }
}

/** The integration web contents the process holds now, by address. */
export async function hostsOf (app: ElectronApplication): Promise<readonly HostFacts[]> {
  return await seam<readonly HostFacts[]>(app, 'hosts')
}
