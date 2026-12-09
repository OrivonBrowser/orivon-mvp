// What the specs of a group the standard marks "confirm each call" share: a launch of the shell over the site of test/apps/integrations/confirm-site/ with its
// standard and its page installed as an integration, the record that page keeps of every call it was asked (the proof that the browser did or did not send a call
// there), a site of its own granted the marked group, and the calls that site makes with what the page sees of each: the value, or the code of the error.
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { findChrome } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { CONFIRM_CODE, CONFIRM_SITE, SCAN_CODE, confirmSiteBundle } from '../apps/integrations/confirm-site/site.mjs'
import { callCode, type MeterOutcome } from './meter-support.js'
import { openSite } from './code-support.js'
import { seam } from './install-seam-support.js'
import { watchUnhandled } from './stream-support.js'

export { CONFIRM_CODE, SCAN_CODE }
export type { MeterOutcome as CallOutcome }

const ORIGIN = `https://${CONFIRM_SITE}`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'confirm') ?? ''
const SCAN_PRINCIPAL = integrationPrincipal(ORIGIN, 'scan') ?? ''

export interface ConfirmRun {
  readonly app: ElectronApplication
  readonly chrome: Page
  /** Every function the page that answers was asked, each `announce` with the address its call named. */
  asked: () => Promise<string[]>
  reset: () => Promise<void>
  /** Every function the scan node's page was asked, each read with the id and path it was given: what the browser read for the check, then the call it sent after it. */
  scanAsked: () => Promise<string[]>
  /** Forgets what the scan node was asked, and the files it was told to lose. */
  resetScan: () => Promise<void>
  /** Makes the scan node fail every read of `path` of the upload `id`, as a node that lost the file does. */
  loseFile: (id: string, path: string) => Promise<void>
  /** A site of its own, open in the active tab and granted the group `publish` of `CONFIRM_CODE`, or the groups `grants` name. */
  site: (id: string, grants?: ReadonlyArray<{ readonly code: string, readonly groups: readonly string[] }>) => Promise<{ site: AppServer, view: Page }>
  close: () => Promise<void>
}

/** Launches the shell, installs the site's standard and its page, and starts the host that answers. */
export async function launchConfirm (): Promise<ConfirmRun> {
  const rig = await startRig({ v1: await withDeclaredTree(confirmSiteBundle()) }, {})
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: { [CONFIRM_SITE]: 'v1' }, owners: ownedByPublisher(CONFIRM_SITE) })
    // A network node may use only a code whose definition the browser holds, so the standard goes in before the page that answers it.
    const standard = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['confirm-standard'])
    const node = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['confirm'])
    if (standard.outcome !== 'installed' || node.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify([standard, node])}`)
    const scanStandard = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['scan-standard'])
    const scanNode = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['scan'])
    if (scanStandard.outcome !== 'installed' || scanNode.outcome !== 'installed') throw new Error(`the scan node was not installed: ${JSON.stringify([scanStandard, scanNode])}`)
    for (const principal of [PRINCIPAL, SCAN_PRINCIPAL]) {
      const started = await seam<{ ok: boolean, reason?: string, detail?: string }>(app, 'start', principal)
      if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
    }
  } catch (error) {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    throw error
  }
  const running = app
  const servers: AppServer[] = []
  return {
    app: running,
    chrome: findChrome(running),
    asked: async () => (await seam<{ asked: string[] }>(running, 'call', PRINCIPAL, 'confirmState')).asked,
    reset: async () => { await seam(running, 'call', PRINCIPAL, 'resetConfirmState') },
    scanAsked: async () => (await seam<{ asked: string[] }>(running, 'call', SCAN_PRINCIPAL, 'scanState')).asked,
    resetScan: async () => { await seam(running, 'call', SCAN_PRINCIPAL, 'resetScanState') },
    loseFile: async (id, path) => { await seam(running, 'call', SCAN_PRINCIPAL, 'loseFile', id, path) },
    site: async (id, grants = [{ code: CONFIRM_CODE, groups: ['publish'] }]) => {
      const opened = await openSite(running, findChrome(running), id, grants)
      servers.push(opened.site)
      watchUnhandled(opened.view)
      return opened
    },
    close: async () => {
      await closeElectron(running)
      await Promise.all(servers.map(async (server) => { await server.close() }))
      await rig.close()
    }
  }
}

/** The page's own call of a function of `CONFIRM_CODE`. */
export async function callConfirm (server: AppServer, view: Page, fn: string, args: readonly unknown[]): Promise<MeterOutcome> {
  return await callCode(server, view, CONFIRM_CODE, fn, args)
}

/** The page's own call of a function of `SCAN_CODE`. */
export async function callScan (server: AppServer, view: Page, fn: string, args: readonly unknown[]): Promise<MeterOutcome> {
  return await callCode(server, view, SCAN_CODE, fn, args)
}
