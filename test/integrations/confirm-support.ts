// What the specs of a group the standard marks "confirm each call" share: a launch of the shell over the site of test/apps/integrations/confirm-site/ with its
// standard and its page installed as an integration, the record that page keeps of every call it was asked (the proof that the browser did or did not send a call
// there), a site of its own granted the marked group, and the calls that site makes with what the page sees of each: the value, or the code of the error.
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { ConfirmCallCounts } from '../../src/main/diagnostics/confirm-each-call-hook.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { runCommand } from '../support/auth-support.js'
import { readReportPreview } from '../support/report-preview.js'
import { activeTabInfo, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { CONFIRM_CODE, CONFIRM_SITE, confirmSiteBundle } from '../apps/integrations/confirm-site/site.mjs'
import { callCode, type MeterOutcome } from './meter-support.js'
import { openSite } from './code-support.js'
import { seam } from './install-seam-support.js'
import { watchUnhandled } from './stream-support.js'

export { CONFIRM_CODE }
export type { MeterOutcome as CallOutcome }

const ORIGIN = `https://${CONFIRM_SITE}`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'confirm') ?? ''

export interface ConfirmRun {
  readonly app: ElectronApplication
  readonly chrome: Page
  /** Every function the page that answers was asked, each `announce` with the address its call named. */
  asked: () => Promise<string[]>
  reset: () => Promise<void>
  /** A site of its own, open in the active tab and granted the group `publish`. */
  site: (id: string) => Promise<{ site: AppServer, view: Page }>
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
    const started = await seam<{ ok: boolean, reason?: string, detail?: string }>(app, 'start', PRINCIPAL)
    if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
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
    site: async (id) => {
      const opened = await openSite(running, findChrome(running), id, [{ code: CONFIRM_CODE, groups: ['publish'] }])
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

/**
 * What `orivon://report` states of how the questions of a confirm-each-call group ended (`browser.confirmCalls`), read where the person reads it: the report's own preview. The report
 * opens over the active tab and its tab is closed again, so the tab in front is the one that was.
 */
export async function reportedConfirmCalls (run: ConfirmRun): Promise<readonly ConfirmCallCounts[]> {
  const open = (): Page[] => run.app.windows().filter((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  await runCommand(run.chrome, 'report.open')
  if (!await waitFor(() => open().length > 0)) throw new Error('the report did not open')
  const page = open()[0] as Page
  const tab = (await activeTabInfo(run.chrome)).activeId as string
  await page.waitForSelector('#report-preview', { state: 'attached' })
  let counts: readonly ConfirmCallCounts[] | undefined
  const read = await waitFor(async () => {
    const { report } = await readReportPreview<{ diagnostics?: { browser?: { confirmCalls?: readonly ConfirmCallCounts[] } } | null }>(page)
    counts = report?.diagnostics?.browser?.confirmCalls
    return counts !== undefined
  })
  await run.chrome.evaluate((id) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(id) }, tab)
  await waitFor(() => open().length === 0)
  if (!read || counts === undefined) throw new Error('the report holds no confirmCalls')
  return counts
}
