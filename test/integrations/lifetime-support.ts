// What the lifetime specs share: two sites that each offer one hosted integration (the page node of test/apps/integrations/eth-node-page/,
// with or without Background execution, and the seal probe), a launch that installs them through the test build's seam, and the reads
// of what the lifetime manager says. A host is started by nothing at launch unless its integration runs in the background.
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { IntegrationHostSeam } from '../../src/main/dev/dev-integration-install.js'
import type { LifetimeFacts } from '../../src/main/dev/dev-integration-lifetime.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { ethNodePageSiteFiles } from '../apps/integrations/eth-node-page/site.mjs'
import { sealProbeSiteFiles } from '../apps/integrations/seal-probe/site.mjs'
import { seam } from './channel-support.js'

export const NODE_SITE = 'lifenode.eth'
export const NODE_ORIGIN = `https://${NODE_SITE}`
export const NODE = integrationPrincipal(NODE_ORIGIN, 'node') ?? ''
export const PROBE_SITE = 'lifeprobe.eth'
export const PROBE_ORIGIN = `https://${PROBE_SITE}`
export const PROBE = integrationPrincipal(PROBE_ORIGIN, 'probe') ?? ''
/** The code the node answers, and the one a router call names. */
export const ETH = 'ETH_NET_0_1'

/** The node's site with `background` set on its declaration: the manifest of the shared fixture, read and written back. */
export function nodeSiteFiles (background: boolean): Record<string, string> {
  const files = ethNodePageSiteFiles({ uses: [] })
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as { integrations: Array<Record<string, unknown>> }
  manifest.integrations = manifest.integrations.map((declaration) => background ? { ...declaration, background: true } : declaration)
  return { ...files, '.well-known/orivon.json': JSON.stringify(manifest) }
}

export interface LifetimeRun {
  /** The running browser: another one after `relaunch`. */
  app: ElectronApplication
  readonly rig: Rig
  userData: string
  /** Ends the browser and starts another on the same profile, as a person quitting and opening it again does. */
  relaunch: (env?: Record<string, string>) => Promise<void>
  close: () => Promise<void>
}

export interface LaunchOptions {
  /** The node's declaration asks for Background execution. */
  readonly nodeBackground: boolean
  /** The seal probe's site is installed too: it always runs in the background. */
  readonly probe?: boolean
  /** Added to the launch's environment (the idle time of an on-demand host, for one). */
  readonly env?: Record<string, string>
  /** The colour scheme the shell runs in, for a visual state. */
  readonly scheme?: 'light' | 'dark'
}

const NAMES = (probe: boolean): Record<string, string> => probe ? { [NODE_SITE]: 'node', [PROBE_SITE]: 'probe' } : { [NODE_SITE]: 'node' }

/** Launches the shell and installs the node (and the probe), the question answered Add to browser. Nothing starts a host but a browser start that finds one asking for Background execution. */
export async function launchSites (options: LaunchOptions): Promise<LifetimeRun> {
  const probe = options.probe === true
  const sites: Record<string, Record<string, string>> = { node: await withDeclaredTree(nodeSiteFiles(options.nodeBackground)) }
  if (probe) sites['probe'] = await withDeclaredTree(sealProbeSiteFiles())
  const rig = await startRig(sites, {})
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: NAMES(probe), ...(options.env === undefined ? {} : { env: options.env }), ...(options.scheme === undefined ? {} : { scheme: options.scheme }) })
    await devGrant(app, grantRequest(NODE_ORIGIN, manifestOf('app.orivon.integrations.lifetime.node', 'Node site')))
    const installed = await seam<{ outcome: string }>(app, 'install', `${NODE_ORIGIN}/`, ['node'])
    if (installed.outcome !== 'installed') throw new Error(`the node was not installed: ${JSON.stringify(installed)}`)
    if (probe) {
      await devGrant(app, grantRequest(PROBE_ORIGIN, manifestOf('app.orivon.integrations.lifetime.probe', 'Probe site')))
      const installedProbe = await seam<{ outcome: string }>(app, 'install', `${PROBE_ORIGIN}/`, ['probe'])
      if (installedProbe.outcome !== 'installed') throw new Error(`the probe was not installed: ${JSON.stringify(installedProbe)}`)
    }
  } catch (error) {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    throw error
  }
  const run: LifetimeRun = {
    app,
    rig,
    userData: profileOf(app),
    relaunch: async (env) => {
      const kept = run.userData
      await closeElectron(run.app, { keepProfile: true })
      run.app = await launchPhase(rig, { names: NAMES(probe), reuse: kept, env: { ...(options.env ?? {}), ...(env ?? {}) }, ...(options.scheme === undefined ? {} : { scheme: options.scheme }) })
    },
    close: async () => {
      await closeElectron(run.app)
      await rig.close()
    }
  }
  return run
}

export const startHost = async (app: ElectronApplication, principal: string): Promise<{ ok: boolean, reason?: string }> => await seam(app, 'start', principal)
export const liveHosts = async (app: ElectronApplication): Promise<string[]> => await seam<string[]>(app, 'live')
export const hostPids = async (app: ElectronApplication): Promise<number[]> => (await seam<Array<{ pid: number }>>(app, 'hosts')).map((host) => host.pid)

export type { IntegrationHostSeam }

export const lifetimes = async (app: ElectronApplication): Promise<LifetimeFacts[]> => await seam<LifetimeFacts[]>(app, 'lifetime')
/** What the manager says of `principal`; a host it has never been asked about is idle. */
export const lifetimeOf = async (app: ElectronApplication, principal: string): Promise<LifetimeFacts> => (await lifetimes(app)).find((facts) => facts.principal === principal) ?? { principal, state: 'idle', skipped: false }

/** Waits until the state of `principal` is one of `states`; the facts then, or undefined at the end of the time. */
export async function reaches (app: ElectronApplication, principal: string, states: readonly string[], ms = 15_000): Promise<LifetimeFacts | undefined> {
  let last = await lifetimeOf(app, principal)
  await waitFor(async () => {
    last = await lifetimeOf(app, principal)
    return states.includes(last.state)
  }, ms)
  return states.includes(last.state) ? last : undefined
}

/** The Available networks popup, opened from the toolbar button of the window in front. */
export async function openNetworks (app: ElectronApplication): Promise<Page> {
  const chrome = findChrome(app)
  await chrome.locator('#networks-btn').click()
  const found = (): Page | undefined => app.windows().find((window) => window.url().endsWith('/renderer/networks/index.html') && !window.isClosed())
  if (!await waitFor(() => found() !== undefined)) throw new Error('the Available networks popup did not open')
  const popup = found() as Page
  await popup.waitForSelector('.card')
  return popup
}

export interface IntegrationCardRead {
  readonly id: string
  readonly name: string
  readonly type: string
  readonly state: string
  readonly button: string
}

/** The integration cards the popup shows now; none while the group is hidden. */
export async function integrationCardsOf (popup: Page): Promise<IntegrationCardRead[]> {
  return await evaluateRetrying(popup, () => document.querySelector<HTMLElement>('#integrations')?.hidden === true
    ? []
    : Array.from(document.querySelectorAll<HTMLElement>('#integrations .integration-card')).map((card) => ({
      id: card.dataset['id'] ?? '',
      name: card.querySelector('.card-name')?.textContent ?? '',
      type: card.querySelector('.card-type')?.textContent ?? '',
      state: card.querySelector('.card-state')?.textContent ?? '',
      button: card.querySelector('.open-integrations')?.textContent ?? ''
    })))
}
