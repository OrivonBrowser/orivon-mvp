// What the specs of a metered group share: a launch of the shell over the site of test/apps/integrations/meter-site/ with its standard and
// its page installed as an integration, the record that page keeps of every call it was asked (the proof that the browser did or did not
// send a call there), a site of its own granted the metered group under a daily budget, and the calls and streams that site makes with
// what the page sees of each: the value, or the code of the error and the reason it carries. A launch may also install the relay, an
// integration that asks the metered group inside the calls of the sites that use it, with a site granted only the relay.
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { METER_CODE, METER_SITE, RELAY_CODE, meterSiteBundle } from '../apps/integrations/meter-site/site.mjs'
import { openSite } from './code-support.js'
import { seam } from './install-seam-support.js'
import { watchUnhandled } from './stream-support.js'

export { METER_CODE, RELAY_CODE }

const ORIGIN = `https://${METER_SITE}`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'meter') ?? ''
const RELAY_PRINCIPAL = integrationPrincipal(ORIGIN, 'relay') ?? ''

/** What the page that answers recorded: every function it was asked, those the browser withdrew and those whose stream it gave back. */
export interface MeterState { readonly asked: string[], readonly cancelled: string[], readonly left: string[] }

export interface MeterRun {
  readonly app: ElectronApplication
  readonly chrome: Page
  state: () => Promise<MeterState>
  reset: () => Promise<void>
  /** A site of its own, open in the active tab and granted `spend` with a daily budget of `budget` tokens. */
  consumer: (id: string, budget: number) => Promise<{ site: AppServer, view: Page }>
  /** A site of its own, open in the active tab and granted the relay's `ask` and nothing of the metered group. */
  asker: (id: string) => Promise<{ site: AppServer, view: Page }>
  /** The relay's own ask of `spend`, made on the integration's behalf, with what it came to: the meter's answer, or `refused: <code>`. Needs a launch with the relay. */
  relayOwn: (request: { readonly report: number, readonly maxTokens: number }) => Promise<{ readonly text: string, readonly usage?: { readonly tokens: number } }>
  close: () => Promise<void>
}

/** Launches the shell, installs the site's standard and its page (and, with `relay`, the relay's), and starts the hosts that answer. */
export async function launchMeter ({ relay = false }: { readonly relay?: boolean } = {}): Promise<MeterRun> {
  const rig = await startRig({ v1: await withDeclaredTree(meterSiteBundle()) }, {})
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: { [METER_SITE]: 'v1' }, owners: ownedByPublisher(METER_SITE) })
    // A network node may use only a code whose definition the browser holds, so the standard goes in before the page that answers it.
    const standard = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['meter-standard'])
    const node = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['meter'])
    if (standard.outcome !== 'installed' || node.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify([standard, node])}`)
    const hosts = [PRINCIPAL]
    if (relay) {
      const relayStandard = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['relay-standard'])
      const relayNode = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['relay'])
      if (relayStandard.outcome !== 'installed' || relayNode.outcome !== 'installed') throw new Error(`the relay was not installed: ${JSON.stringify([relayStandard, relayNode])}`)
      hosts.push(RELAY_PRINCIPAL)
    }
    for (const principal of hosts) {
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
    state: async () => await seam<MeterState>(running, 'call', PRINCIPAL, 'meterState'),
    reset: async () => { await seam(running, 'call', PRINCIPAL, 'resetMeterState') },
    consumer: async (id, budget) => {
      const opened = await openSite(running, findChrome(running), id, [{ code: METER_CODE, groups: ['spend'], budgets: { spend: budget } }])
      servers.push(opened.site)
      watchUnhandled(opened.view)
      return opened
    },
    asker: async (id) => {
      const opened = await openSite(running, findChrome(running), id, [{ code: RELAY_CODE, groups: ['ask'] }])
      servers.push(opened.site)
      watchUnhandled(opened.view)
      return opened
    },
    relayOwn: async (request) => await seam(running, 'call', RELAY_PRINCIPAL, 'relayOwn', request),
    close: async () => {
      await closeElectron(running)
      await Promise.all(servers.map(async (server) => { await server.close() }))
      await rig.close()
    }
  }
}

/** What a call or a stream came to for the page: its value, or the code of the error and the reason that error carries. */
export type MeterOutcome = { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: string, readonly reason: string | null }

/** The page's own call of a plain function of `METER_CODE`. */
export async function callMeter (server: AppServer, view: Page, fn: string, args: readonly unknown[]): Promise<MeterOutcome> {
  return await callCode(server, view, METER_CODE, fn, args)
}

/** The page's own call of a plain function of `code`. */
export async function callCode (server: AppServer, view: Page, code: string, fn: string, args: readonly unknown[]): Promise<MeterOutcome> {
  return await pageCall(server, view, async (request: { code: string, fn: string, args: unknown[] }) => {
    const orivon = (window as unknown as { orivon: { use: (code: string) => Promise<Record<string, (...args: unknown[]) => Promise<unknown>> | null> } }).orivon
    try {
      const handle = await orivon.use(request.code)
      if (handle === null) return { ok: false as const, code: 'no-handle', reason: null }
      return { ok: true as const, value: await handle[request.fn]!(...request.args) }
    } catch (error) {
      const raised = error as { code?: string, platformCode?: string }
      return { ok: false as const, code: raised.code ?? String(error), reason: raised.platformCode ?? null }
    }
  }, { code, fn, args: [...args] })
}

/** The page's read of a stream of `METER_CODE` to its end: the items, and the final value or the error it ended with. */
export async function streamMeter (server: AppServer, view: Page, fn: string, args: readonly unknown[]): Promise<{ readonly items: unknown[], readonly outcome: MeterOutcome }> {
  return await pageCall(server, view, async (request: { code: string, fn: string, args: unknown[] }) => {
    type Stream = AsyncIterable<unknown> & { result: Promise<unknown> }
    const orivon = (window as unknown as { orivon: { use: (code: string) => Promise<Record<string, (...args: unknown[]) => Stream> | null> } }).orivon
    const items: unknown[] = []
    try {
      const handle = await orivon.use(request.code)
      if (handle === null) return { items, outcome: { ok: false as const, code: 'no-handle', reason: null } }
      const stream = handle[request.fn]!(...request.args)
      for await (const item of stream) items.push(item)
      return { items, outcome: { ok: true as const, value: await stream.result } }
    } catch (error) {
      const raised = error as { code?: string, platformCode?: string }
      return { items, outcome: { ok: false as const, code: raised.code ?? String(error), reason: raised.platformCode ?? null } }
    }
  }, { code: METER_CODE, fn, args: [...args] })
}

/** Waits until `ready` holds of what the page that answers recorded. */
export async function providerWhen (run: MeterRun, ready: (state: MeterState) => boolean, timeoutMs = 20_000): Promise<MeterState> {
  let seen = await run.state()
  await waitFor(async () => { seen = await run.state(); return ready(seen) }, timeoutMs)
  return seen
}

const RELAY_ROW = '#section-uses li.budget'

/** The relay's entry in Integrations, loaded afresh so that it draws the day's use as it stands. */
export async function relayEntry (run: MeterRun): Promise<Page> {
  const page = await openIntegrations(run.app, run.chrome, entryPath(`${ORIGIN}#relay`))
  await page.reload()
  await page.waitForLoadState('load')
  await page.waitForSelector(RELAY_ROW)
  return page
}

/** The relay's use of the day as its entry words it, with the limit beside it or "(no limit)". */
export const relayUse = async (page: Page): Promise<string> => (await page.locator(`${RELAY_ROW} .budget-use`).textContent()) ?? ''

/**
 * Sets the relay's daily limit on its entry as the person does, or takes it off with an empty box, and waits for the row to read `shows`. The page
 * draws the row again when what it shows changes, which drops a number typed in the one it replaces, so a number that does not enable Set is typed again.
 */
export async function setRelayLimit (page: Page, text: string, shows: string): Promise<void> {
  const row = page.locator(RELAY_ROW)
  const set = row.getByRole('button', { name: /^Set the daily limit/ })
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await row.locator('.budget-input').fill(text)
    if (!(await waitFor(async () => await set.isEnabled(), 2_500))) continue
    try {
      await set.click({ timeout: 5_000 })
      break
    } catch {
      // The row was drawn again under the pointer: type the number into the new one.
    }
  }
  if (!(await waitFor(async () => (await relayUse(page)) === shows, 30_000))) throw new Error(`the relay's row reads ${await relayUse(page)}, not ${shows}`)
}
