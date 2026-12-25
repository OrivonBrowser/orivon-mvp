// What the lifetime specs share: two sites that each offer one hosted integration (the page node of test/apps/integrations/node-pages/eth/,
// with or without Background execution, and the seal probe), a launch that installs them through the test build's seam, and the reads
// of what the lifetime manager says. A host is started by nothing at launch unless its integration runs in the background.
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { IntegrationHostSeam } from '../../src/main/dev/dev-integration-install.js'
import type { LifetimeFacts } from '../../src/main/dev/dev-integration-lifetime.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { isPacketRow, packetRowId } from '../support/preinstalled-packets.js'
import { evaluateRetrying, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { ethNodePageSiteFiles } from '../apps/integrations/node-pages/eth-site.mjs'
import { sealProbeSiteFiles } from '../apps/integrations/seal-probe/site.mjs'
import { seam } from './channel-support.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { IPFS_DECLARATION_ID } from '../../src/packages/ipfs/integration/declaration.js'
import { IPFS_PACKET } from '../../src/packages/ipfs/listing.js'

export const PROBE_SITE = 'lifeprobe.eth'
export const PROBE_ORIGIN = `https://${PROBE_SITE}`
export const PROBE = integrationPrincipal(PROBE_ORIGIN, 'probe') ?? ''
/** The code the node answers, and the one a router call names. */
export const ETH = 'ETH_NET_0_1'

/** The node's site with `background` set on its declaration: the manifest of the shared fixture, read and written back. A node of Ethereum cannot be served from a `.eth` name, which is read through a node, so each site is reached by the address of its own content; `version` tells two copies of the node apart. */
export function nodeSiteFiles (background: boolean, version = '1.0.0', appId?: string): Record<string, string> {
  const files = ethNodePageSiteFiles({ uses: [], version, ...(appId === undefined ? {} : { appId }) })
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as { integrations: Array<Record<string, unknown>> }
  manifest.integrations = manifest.integrations.map((declaration) => background ? { ...declaration, background: true } : declaration)
  return { ...files, '.well-known/orivon.json': JSON.stringify(manifest) }
}

export interface LifetimeRun {
  /** The running browser: another one after `relaunch`. */
  app: ElectronApplication
  readonly rig: Rig
  /** The address the node's site is served from, and the node's principal. */
  readonly nodeOrigin: string
  readonly node: string
  /** The second copy of the node, in the row after the first, for a call that names no provider; empty unless `secondNode` was asked for. */
  readonly secondOrigin: string
  readonly second: string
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
  /** The probe's tunnel declares a connect of its own, so its host is started with `net`. */
  readonly probeNet?: boolean
  /** A second site offering the same node is installed, and both are placed before the browser's own, the first one first. */
  readonly secondNode?: boolean
  /** Added to the launch's environment (the idle time of an on-demand host, for one). */
  readonly env?: Record<string, string>
  /** The colour scheme the shell runs in, for a visual state. */
  readonly scheme?: 'light' | 'dark'
}

const NAMES = (probe: boolean): Record<string, string> => probe ? { [PROBE_SITE]: 'probe' } : {}

/** How long a launch waits for the IPFS package's reader to be added: a pass the first window does not wait for in full, or that is tried again in the background, adds it after the window is up. */
const READER_ADDED_MS = 45_000

/** Whether the profile holds a row of the IPFS package's reader, which reads the address each site here is served from: a site is installed once it does. */
export async function readerAdded (app: ElectronApplication): Promise<boolean> {
  const reader = packetRowId(IPFS_PACKET, IPFS_DECLARATION_ID)
  return await waitFor(() => readInstalledEntries(profileOf(app)).some((entry) => entry.id === reader || entry.id.startsWith(`${reader}@`)), READER_ADDED_MS)
}

/** Launches the shell and installs the node (and the probe), the question answered Add to browser. Nothing starts a host but a browser start that finds one asking for Background execution. */
export async function launchSites (options: LaunchOptions): Promise<LifetimeRun> {
  const probe = options.probe === true
  const sites: Record<string, Record<string, string>> = { node: await withDeclaredTree(nodeSiteFiles(options.nodeBackground)) }
  const second = options.secondNode === true
  if (probe) sites['probe'] = await withDeclaredTree(sealProbeSiteFiles(options.probeNet === true ? { capabilities: { net: { tcp: { connect: ['a.example:443'] } } } } : {}))
  if (second) sites['second'] = await withDeclaredTree(nodeSiteFiles(false, '1.0.1', 'second.node.example'))
  const rig = await startRig(sites, {})
  const nodeOrigin = `https://${rig.gateway.roots['node']!}.ipfs.orivon`
  const secondOrigin = second ? `https://${rig.gateway.roots['second']!}.ipfs.orivon` : ''
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: NAMES(probe), owners: ownedByPublisher(...Object.keys(NAMES(probe))), ...(options.env === undefined ? {} : { env: options.env }), ...(options.scheme === undefined ? {} : { scheme: options.scheme }) })
    if (!await readerAdded(app)) throw new Error('the IPFS package\'s reader was not added, so no site served from the address of its content can be installed')
    await devGrant(app, grantRequest(nodeOrigin, manifestOf('app.orivon.integrations.lifetime.node', 'Node site')))
    const installed = await seam<{ outcome: string }>(app, 'install', `${nodeOrigin}/`, ['node'])
    if (installed.outcome !== 'installed') throw new Error(`the node was not installed: ${JSON.stringify(installed)}`)
    if (second) {
      await devGrant(app, grantRequest(secondOrigin, manifestOf('app.orivon.integrations.lifetime.second', 'Second node site')))
      const installedSecond = await seam<{ outcome: string }>(app, 'install', `${secondOrigin}/`, ['node'])
      if (installedSecond.outcome !== 'installed') throw new Error(`the second node was not installed: ${JSON.stringify(installedSecond)}`)
      for (const [index, origin] of [nodeOrigin, secondOrigin].entries()) {
        const row = readInstalledEntries(profileOf(app)).find((entry) => entry.id === `${origin}#node`)
        const placed = await seam<{ ok: boolean }>(app, 'place', `${origin}#node`, row?.key ?? '', index)
        if (!placed.ok) throw new Error(`the node of ${origin} was not placed: ${JSON.stringify(placed)}`)
      }
    }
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
    nodeOrigin,
    node: integrationPrincipal(nodeOrigin, 'node') ?? '',
    secondOrigin,
    second: second ? integrationPrincipal(secondOrigin, 'node') ?? '' : '',
    userData: profileOf(app),
    relaunch: async (env) => {
      const kept = run.userData
      await closeElectron(run.app, { keepProfile: true })
      run.app = await launchPhase(rig, { names: NAMES(probe), owners: ownedByPublisher(...Object.keys(NAMES(probe))), reuse: kept, env: { ...(options.env ?? {}), ...(env ?? {}) }, ...(options.scheme === undefined ? {} : { scheme: options.scheme }) })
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

/**
 * The pid of a host's renderer once it is a process of the system. A host's web contents answers pid 0 while its renderer is being made and after it ended,
 * so a bare "a pid that is not the old one" takes a dying host for the one that was started again, and `process.kill(0)` signals the whole process group.
 */
export async function liveHostPid (app: ElectronApplication, ms = 15_000): Promise<number | undefined> {
  let found: number | undefined
  await waitFor(async () => {
    found = (await hostPids(app)).find((pid) => pid > 0)
    return found !== undefined
  }, ms)
  return found
}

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

/** The integration cards of the spec's own integrations the popup shows now, none while the group is hidden. The rows the packets of this build add may show a card of their own (a node they need is not set up), so these are left out. */
export async function integrationCardsOf (popup: Page): Promise<IntegrationCardRead[]> {
  const cards: IntegrationCardRead[] = await evaluateRetrying(popup, () => document.querySelector<HTMLElement>('#integrations')?.hidden === true
    ? []
    : Array.from(document.querySelectorAll<HTMLElement>('#integrations .integration-card')).map((card) => ({
      id: card.dataset['id'] ?? '',
      name: card.querySelector('.card-name')?.textContent ?? '',
      type: card.querySelector('.card-type')?.textContent ?? '',
      state: card.querySelector('.card-state')?.textContent ?? '',
      button: card.querySelector('.open-integrations')?.textContent ?? ''
    })))
  return cards.filter((card) => !isPacketRow(card))
}
