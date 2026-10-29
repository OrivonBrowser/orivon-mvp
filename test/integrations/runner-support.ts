// What the specs of the node runner share: a site that offers the node of test/apps/integrations/runner-node/, a launch that installs
// it and opens its page in the Integrations page, and the reads of the sheet and the panel it opens.
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { HostFacts } from '../../src/main/dev/dev-integration-install.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { runnerNodeSiteFiles } from '../apps/integrations/runner-node/site.mjs'
import { seam } from './channel-support.js'

export const RUNNER_SITE = 'runnersite.eth'
export const RUNNER_ORIGIN = `https://${RUNNER_SITE}`
export const RUNNER_URL = `${RUNNER_ORIGIN}/runner.html`
export const RUNNER_NODE = integrationPrincipal(RUNNER_ORIGIN, 'node') ?? ''
export const NODE_NAME = 'Chain node'

export interface RunnerRun {
  readonly app: ElectronApplication
  readonly chrome: Page
  readonly rig: Rig
  /** The Integrations tab on the integration's own page, its runner not yet opened. */
  openEntry: () => Promise<Page>
  close: () => Promise<void>
}

/** The page a window of `app` shows at an address that starts with `prefix`. */
export const pageAt = (app: ElectronApplication, prefix: string): Page | undefined => app.windows().find((window) => window.url().startsWith(prefix))

/** Launches the shell on a site that offers the node with its runner, installs the node and leaves its host stopped. */
export async function launchRunnerSite (options: { readonly scheme?: 'light' | 'dark', readonly runner?: string | null } = {}): Promise<RunnerRun> {
  const rig = await startRig({ v1: await withDeclaredTree(runnerNodeSiteFiles(options.runner === undefined ? {} : { runner: options.runner })) }, {})
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: { [RUNNER_SITE]: 'v1' }, ...(options.scheme === undefined ? {} : { scheme: options.scheme }) })
    await devGrant(app, grantRequest(RUNNER_ORIGIN, manifestOf('app.orivon.integrations.runner', 'Runner site')))
    const installed = await seam<{ outcome: string }>(app, 'install', `${RUNNER_ORIGIN}/`, ['node'])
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
    openEntry: async () => {
      const page = await openIntegrations(running, chrome)
      await page.locator('.irow', { hasText: NODE_NAME }).locator('.btn.icon').click()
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
  if (!await waitFor(() => pageAt(run.app, RUNNER_URL) !== undefined, 20_000)) throw new Error('the runner page never opened')
  const panel = pageAt(run.app, RUNNER_URL) as Page
  await panel.waitForLoadState('load')
  return panel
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
