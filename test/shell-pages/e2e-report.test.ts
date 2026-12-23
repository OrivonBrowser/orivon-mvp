// The bug report in the running shell: the form shows the literal report and nothing leaves until Send; a
// crashed tab's card opens it at that crash; a report can be deleted from the server; and a fatal error in the
// main process is offered for report at the next start. A loopback ingest stands in for the server.
// Set ORIVON_UI_SHOTS_DIR to also write screenshots in both colour schemes.
import { mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { listDumps } from '../../src/main/diagnostics/dump-files.js'
import { LOGGED_STALL_MS, STALL_TICK_MS } from '../../src/main/diagnostics/main-stalls.js'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { startIngest } from '../support/telemetry-ingest.js'
import type { Ingest } from '../support/telemetry-ingest.js'
import { delay, findChrome, HERMETIC_RESOLVER, popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { readReportPreview } from '../support/report-preview.js'
import { withoutPackets } from '../support/preinstalled-packets.js'

const SHOTS_DIR = process.env['ORIVON_UI_SHOTS_DIR']
const TOP_LEVEL = ['schema', 'reportId', 'description', 'contact', 'version', 'crash', 'diagnostics', 'log', 'page', 'dump']

let server: FixtureServer
let ingest: Ingest

beforeAll(async () => {
  server = await startServer((request, response) => { html(response, `<!doctype html><title>crash fixture</title><body><h1>${request.url ?? '/'}</h1></body>`) })
  ingest = await startIngest()
})

afterAll(async () => {
  await server.close()
  await ingest.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

type App = ElectronApplication

const launch = async (options: Parameters<typeof launchShell>[0] = {}): ReturnType<typeof launchShell> => await launchShell({ ...options, env: { ORIVON_TELEMETRY_URL: ingest.url, ...(options.env ?? {}) } })

async function runCommand (chrome: Page, id: string): Promise<void> {
  await chrome.evaluate((command) => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand(command) }, id)
}

async function pageAt (app: App, prefix: string): Promise<Page> {
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith(prefix) && !w.isClosed())), `${prefix} did not open`).toBe(true)
  const page = app.windows().find((w) => w.url().startsWith(prefix) && !w.isClosed()) as Page
  await page.waitForSelector('#report-what')
  return page
}

async function shoot (page: Page, name: string): Promise<void> {
  if (SHOTS_DIR === undefined) return
  mkdirSync(SHOTS_DIR, { recursive: true })
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.evaluate(() => { window.scrollTo(0, 0) })
    await delay(400)
    await page.screenshot({ path: join(SHOTS_DIR, `${name}-${scheme}.png`) })
  }
}

const previewOf = async (page: Page): Promise<Record<string, unknown>> => (await readReportPreview(page)).report ?? {}

/** Waits until the preview, which main rebuilds shortly after each change, satisfies `ok`. */
async function previewWhere (page: Page, ok: (report: Record<string, unknown>) => boolean): Promise<Record<string, unknown>> {
  let last: Record<string, unknown> = {}
  // A preview that is not drawn yet is no report: every field of it reads as absent, which some questions would take for an answer.
  expect(await waitFor(async () => { last = await previewOf(page); return Object.keys(last).length > 0 && ok(last) }), JSON.stringify(last).slice(0, 400)).toBe(true)
  return last
}

/** What each folder under the crash folder holds, for a failure message. */
const listFolders = (dir: string): Record<string, string[] | string> => {
  const out: Record<string, string[] | string> = {}
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) { try { out[entry.name] = readdirSync(join(dir, entry.name)) } catch (error) { out[entry.name] = String(error) } }
    }
  } catch (error) { out['.'] = String(error) }
  return out
}
const reportRequests = (): Ingest['requests'] => ingest.requests.filter((request) => request.path.endsWith('/report'))

it('shows the literal report, sends it only on Send, and deletes it from the server on request', async () => {
  const { app, chrome } = await launch()
  try {
    await runCommand(chrome, 'report.open')
    const page = await pageAt(app, 'orivon://report')
    expect(await page.locator('h1').textContent()).toBe('Report a problem')

    // Nothing is sent by opening the page, and it cannot be sent without a description.
    expect(await page.locator('#report-send').isDisabled()).toBe(true)
    expect(await page.locator('#report-disclosure').textContent()).toContain('AI coding assistant')
    expect(reportRequests()).toEqual([])
    await shoot(page, 'report-empty')

    await page.fill('#report-what', 'The  toolbar jumps when I open a tab')
    await page.fill('#report-contact', 'someone@example.org')
    // Each field rebuilds the preview on its own, so wait for both: a preview of the description alone has no contact yet.
    const shown = await previewWhere(page, (report) => report['description'] === 'The  toolbar jumps when I open a tab' && report['contact'] === 'someone@example.org')
    expect(Object.keys(shown)).toEqual(TOP_LEVEL)
    expect(shown).toMatchObject({ schema: 1, contact: 'someone@example.org', crash: null, page: null, dump: null })
    expect(shown['diagnostics']).not.toBeNull()
    expect(Array.isArray(shown['log'])).toBe(true)
    expect(await page.locator('#report-send').isDisabled()).toBe(false)

    // The boxes decide what is in the report.
    await page.uncheck('#report-diagnostics')
    await page.uncheck('#report-log')
    await previewWhere(page, (report) => report['diagnostics'] === null && report['log'] === null)
    await page.check('#report-diagnostics')
    await page.check('#report-log')
    const full = await previewWhere(page, (report) => report['diagnostics'] !== null && report['log'] !== null)
    await page.locator('#report-whole summary').click()
    await shoot(page, 'report-filled')

    await page.click('#report-send')
    await page.waitForSelector('#report-id')
    const reportId = await page.locator('#report-id').textContent() ?? ''
    expect(reportId).toMatch(/^[0-9a-f]{32}$/)
    expect(await page.locator('#report-sent-banner').textContent()).toContain('Sent. Report ID')

    expect(reportRequests()).toHaveLength(1)
    const body = reportRequests()[0]?.body as Record<string, unknown>
    expect(Object.keys(body)).toEqual(TOP_LEVEL)
    expect(body).toMatchObject({ schema: 1, reportId, description: 'The  toolbar jumps when I open a tab', contact: 'someone@example.org', crash: null, page: null, dump: null })
    expect(body['version']).toMatch(/^[0-9A-Za-z.+-]{1,32}$/)
    // The literal preview is what was sent: the diagnostics and the log of the moment the page asked.
    expect(body['diagnostics']).toEqual(full['diagnostics'])
    expect(Object.keys(body['diagnostics'] as object)).toEqual(['app', 'system', 'gpu', 'displays', 'processes', 'browser', 'networks', 'tunnels', 'integrationScores', 'integrationHosts', 'webFetch', 'packages', 'integrationReports', 'loads', 'startup', 'recentCrashes', 'problems'])
    // Where the tunnels stand: a word for each and counts of nothing else, so no address of the site a tunnel came from, and no key of it, is in the report.
    const tunnels = (body['diagnostics'] as { tunnels: Array<Record<string, unknown>> }).tunnels
    for (const tunnel of tunnels) expect(Object.keys(tunnel)).toEqual(['id', 'on', 'state', 'connections', 'strikes'])
    expect(JSON.stringify(tunnels)).not.toMatch(/:\/\/|\.eth|[0-9a-f]{16}/)
    // The start-up record of this run: the launch's own marks, whole milliseconds, and the hooks that ran.
    const startup = (body['diagnostics'] as { startup: { complete: boolean, marks: Record<string, number | null>, hooks: Array<{ name: string, phase: string, ms: number }> } }).startup
    for (const name of ['entry', 'launched', 'bootStart', 'appReady', 'afterReadyDone', 'afterWindowDone', 'storesLoaded', 'firstWindowCreated']) expect(Number.isInteger(startup.marks[name])).toBe(true)
    expect(startup.hooks.length).toBeGreaterThan(0)
    expect(startup.hooks.every((hook) => Number.isInteger(hook.ms) && ['beforeReady', 'afterReady', 'afterWindow'].includes(hook.phase))).toBe(true)
    // Nothing has asked the browser's side of the Swarm node: its key has not been asked for, and it has counted no call. The package says it in its own section, under the packages key.
    // Beside them it states where the node's API port stands at the broker, in one word: nothing has asked for the node, so its page has not taken the port and no integration holds it (`not-held`).
    const { apiPort: swarmApiPort, ...swarmSection } = (body['diagnostics'] as { packages: { swarm?: Record<string, unknown> } }).packages.swarm ?? {}
    expect(swarmApiPort).toBe('not-held')
    expect(swarmSection).toEqual({ key: 'unused', plainLeft: false, chainCalls: {}, broadcasts: { allowed: 0, refused: {} }, storage: { batch: 'none' } })
    // Nothing has used the wallet's send form: its counts are one flat record, every one at zero.
    expect((body['diagnostics'] as { browser: { walletSends: unknown } }).browser.walletSends).toEqual({ lookupAnswered: 0, lookupProven: 0, lookupNoAccount: 0, lookupInvalid: 0, lookupUnavailable: 0, lookupTimeout: 0, lookupLimit: 0, lookupClosed: 0, typedTaken: 0, typedRefused: 0, begun: 0, recheckSame: 0, recheckChanged: 0, recheckUnread: 0, sendStale: 0, sendInvalid: 0, sendBusy: 0, sendUnavailable: 0, sendRefused: 0, sendClosed: 0, sendPaid: 0, sendDeclined: 0, sendNavigated: 0, sendPageGone: 0, sendFailed: 0, sendUnknown: 0, sendExpired: 0, sendChanged: 0, sendUnread: 0 })
    // The one-time rewrite of the stored pins is done at the first start (nothing was stored in the earlier form), and the report states it as a state, tries, and three counts: no app, address or path.
    expect((body['diagnostics'] as { browser: { pinFormat: unknown } }).browser.pinFormat).toEqual({ state: 'done', attempts: 1, rewritten: 0, skipped: 0, earlierRead: 0 })
    // Nothing has made Orivon the computer's app for the links of a scheme: the report states how many, as one number.
    expect((body['diagnostics'] as { browser: { systemSchemeApps: unknown } }).browser.systemSchemeApps).toBe(0)
    // The choice of servers for a light client is the package's to state (`packages.helios`): the settings block holds no copy of it, and the browser states no count of servers of their own.
    const browserBlock = (body['diagnostics'] as { browser: { settings: Record<string, unknown> } }).browser
    expect(browserBlock).not.toHaveProperty('ownServers')
    expect(browserBlock.settings).not.toHaveProperty(['web3.ethServers'])
    expect(browserBlock.settings).not.toHaveProperty(['web3.gnosisServers'])
    // Nothing writes an earlier version's switches of the light clients now, so the settings block does not state them as live switches: the package's section says whether its client has started, and what the carry did with them stays stated.
    expect(browserBlock.settings).not.toHaveProperty(['web3.lightClient'])
    expect(browserBlock.settings).not.toHaveProperty(['web3.nodeLightClient'])
    expect(browserBlock.settings).toHaveProperty(['web3.lightClientCarried'])
    expect(browserBlock.settings).toHaveProperty(['web3.nodeLightClientCarried'])
    // No call of a confirm-each-call group was asked about, and the browser owes no integration host a retirement: counts of nothing, in the words the report holds.
    const counted = body['diagnostics'] as { browser: { confirmCalls: unknown }, integrationHosts: { owes: unknown } }
    expect(counted.browser.confirmCalls).toEqual([])
    expect(counted.integrationHosts.owes).toEqual({ hosts: 0, spaces: 0 })
    // The installed apps' pins are counted as followed and fixed, with how many apps a report left unread: three whole numbers, and nothing that names an app, an address or a content id.
    const pins = (body['diagnostics'] as { browser: { installedPins: Record<string, unknown> } }).browser.installedPins
    expect(Object.keys(pins)).toEqual(['followed', 'fixed', 'unread'])
    expect(Object.values(pins).every((count) => Number.isSafeInteger(count) && (count as number) >= 0)).toBe(true)
    // The packages add their own sections under one key, by package name: every value is a count, a switch or a fixed word, and nothing a site asked is in them.
    const packages = (body['diagnostics'] as { packages: Record<string, unknown> }).packages
    expect(Object.keys(packages)).toEqual(Object.keys(packages).sort())
    const leaves = (value: unknown): unknown[] => typeof value === 'object' && value !== null ? Object.values(value).flatMap(leaves) : [value]
    const keys = (value: unknown): string[] => typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([key, entry]) => [key, ...keys(entry)]) : []
    for (const leaf of leaves(packages)) expect(typeof leaf === 'number' || typeof leaf === 'boolean' || (typeof leaf === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(leaf))).toBe(true)
    for (const key of Object.values(packages).flatMap(keys)) expect(key).toMatch(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/)
    expect(JSON.stringify(packages)).not.toContain(new URL(server.origin).host)
    // Integration hosts are stated by kind, whether they run in the background, source, state and route, and no host carries a name, a site or an address; a host the machine's memory put to sleep says only its kind and the memory it saw.
    const hosts = (body['diagnostics'] as { integrationHosts: { hosts: Array<Record<string, unknown>>, lastSlept?: Record<string, unknown> } }).integrationHosts
    expect(hosts.hosts.every((host) => Object.keys(host).join() === 'kind,background,source,state,route')).toBe(true)
    // Nothing in this run goes through a tunnel, so every host takes the route its declaration has.
    expect(hosts.hosts.every((host) => host['route'] === 'own')).toBe(true)
    expect(hosts.lastSlept === undefined || Object.keys(hosts.lastSlept).join() === 'kind,freeMb,lineMb').toBe(true)
    const scores = (body['diagnostics'] as { integrationScores: Array<{ row: string, filedBy: string }> }).integrationScores
    expect(scores.some((line) => line.filedBy === 'builtin' && line.row.startsWith('builtin:'))).toBe(true)
    expect(scores.every((line) => line.row === 'installed' || line.row.startsWith('builtin:'))).toBe(true)
    // Main states WebGPU's state and the reason in one word each; on a virtual display it is off.
    const webgpu = (body['diagnostics'] as { gpu: { webgpu: Record<string, string> } }).gpu.webgpu
    expect(Object.keys(webgpu)).toEqual(['state', 'reason'])
    if (process.platform === 'linux') expect(webgpu).toEqual({ state: 'unavailable', reason: expect.stringMatching(/^(software-only|x11|xwayland)$/) })
    const home = await app.evaluate(({ app: electronApp }) => electronApp.getPath('home'))
    expect(JSON.stringify(body)).not.toContain(home)
    await shoot(page, 'report-sent')

    // The report is listed, and deleting it asks the server.
    const row = page.locator(`.sent-row[data-report-id="${reportId}"]`)
    await row.waitFor()
    await row.locator('.btn.danger').click()
    expect(await row.locator('.btn.danger').textContent()).toBe('Click again to delete')
    await row.locator('.btn.danger').click()
    await page.waitForSelector('#report-sent-empty')
    const erase = ingest.requests.find((request) => request.path.endsWith('/report-erase'))
    expect(erase?.body).toEqual({ schema: 1, reportId })
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('keeps the form and says why when the server refuses, and sends the same report ID again on a retry', async () => {
  const { app, chrome } = await launch()
  try {
    ingest.requests.length = 0
    await runCommand(chrome, 'report.open')
    const page = await pageAt(app, 'orivon://report')
    await page.fill('#report-what', 'Retry me')
    await previewWhere(page, (report) => report['description'] === 'Retry me')
    ingest.respondWith(503)
    await page.click('#report-send')
    await page.waitForSelector('#report-failed')
    expect(await page.locator('#report-failed').textContent()).toContain('cannot take more reports')
    expect(await page.inputValue('#report-what')).toBe('Retry me')
    ingest.respondWith(204)
    await page.click('#report-send')
    await page.waitForSelector('#report-id')
    const ids = reportRequests().map((request) => request.body['reportId'])
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBe(ids[1])
  } finally {
    ingest.respondWith(204)
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('offers Report on a crashed tab\'s card, which opens the form at that crash', async () => {
  const { app, chrome } = await launch()
  try {
    ingest.requests.length = 0
    const address = `${server.origin}/`
    await visit(app, chrome, address)
    await app.evaluate(({ webContents }, target) => {
      const wc = webContents.getAllWebContents().find((candidate) => candidate.getURL() === target)
      if (wc === undefined) throw new Error(`no webContents at ${target}`)
      setTimeout(() => { wc.forcefullyCrashRenderer() }, 0)
    }, address)
    expect(await waitFor(async () => await popoverShown(app, 'overlay=sad-tab'))).toBe(true)
    expect(await waitFor(() => app.windows().some((w) => w.url().includes('overlay=sad-tab') && !w.isClosed()))).toBe(true)
    const card = app.windows().filter((w) => w.url().includes('overlay=sad-tab') && !w.isClosed()).at(-1) as Page
    await card.waitForSelector('.sad .btn')
    expect(await card.locator('.sad .btn').allTextContents()).toEqual(['Report', 'Close tab', 'Reload'])
    // Crashpad writes the dump a moment after the process dies; the form lists it only if it is there when it opens.
    // The folders are the ones the product lists: Windows writes to `reports`, the others to `pending`.
    const crashDir = await app.evaluate(({ app: electronApp }) => electronApp.getPath('crashDumps'))
    const dumpFound = await waitFor(() => listDumps(crashDir).length > 0)
    expect(dumpFound, `no .dmp under ${crashDir}: ${JSON.stringify(listFolders(crashDir))}`).toBe(true)
    await card.getByRole('button', { name: 'Report', exact: true }).click()

    const page = await pageAt(app, 'orivon://report/crash/')
    // The list of crashes is drawn once the report was read.
    expect(await waitFor(async () => await page.inputValue('#report-crash') !== '')).toBe(true)
    const chosen = await page.inputValue('#report-crash')
    expect(chosen).toMatch(/^[0-9a-f]{16}$/)
    const crashShown = await previewWhere(page, (report) => report['crash'] !== null)
    expect(crashShown['crash']).toMatchObject({ kind: 'renderer', process: 'tab' })
    // The page address is offered, and off.
    expect(await page.locator('#report-page').isChecked()).toBe(false)
    expect(crashShown['page']).toBeNull()
    await page.check('#report-page')
    const withPage = await previewWhere(page, (report) => report['page'] === address)
    expect(withPage['page']).toBe(address)
    // The dump is offered with its size and stays off until ticked; ticked, it goes as bytes and the preview shows its size.
    expect(await page.locator('#report-dump').isChecked()).toBe(false)
    expect(await page.locator('#report-dump').locator('xpath=ancestor::label').textContent()).toMatch(/crash dump \(\d+ KB\)/)
    await page.check('#report-dump')
    const withDump = await previewWhere(page, (report) => report['dump'] !== null)
    expect((withDump['dump'] as { base64: string }).base64).toMatch(/^<\d+ bytes of binary>$/)
    await page.fill('#report-what', 'The page died')
    await previewWhere(page, (report) => report['description'] === 'The page died')
    await shoot(page, 'report-crash')
    await page.click('#report-send')
    await page.waitForSelector('#report-id')
    const body = reportRequests()[0]?.body as { crash: Record<string, unknown>, page: string, dump: { base64: string, bytes: number } }
    const bytes = Buffer.from(body.dump.base64, 'base64')
    expect(bytes.length).toBe(body.dump.bytes)
    expect(bytes.subarray(0, 4).toString('latin1')).toBe('MDMP')
    expect(body.crash['kind']).toBe('renderer')
    expect(body.page).toBe(address)
    expect(Object.keys(body.crash)).toEqual(['kind', 'at', 'process', 'reason', 'exitCode', 'message', 'stack'])
    expect(body.crash['at']).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
    // Crash dumps are written beside the profile, not in a folder of their own.
    const where = await app.evaluate(({ app: electronApp }) => ({ dumps: electronApp.getPath('crashDumps'), data: electronApp.getPath('userData') }))
    expect(where.dumps.startsWith(where.data)).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('keeps what was typed when the report tab loads again, as a Report link elsewhere makes it', async () => {
  const { app, chrome } = await launch()
  try {
    await runCommand(chrome, 'report.open')
    const page = await pageAt(app, 'orivon://report')
    await page.fill('#report-what', 'Half of what I meant to say')
    await page.fill('#report-contact', 'someone@example.org')
    await page.reload()
    await page.waitForSelector('#report-what')
    expect(await page.inputValue('#report-what')).toBe('Half of what I meant to say')
    expect(await page.inputValue('#report-contact')).toBe('someone@example.org')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('opens with nothing chosen when the address names a problem this run never noted', async () => {
  // A run that adds no packet notes no problem of its own: the packets of a first start note theirs (a name resolver not yet added, an install check that failed) while they are added.
  const noPackets = withoutPackets()
  const { app, chrome } = await launch({ env: noPackets.env })
  try {
    await clickAddressBarRetrying(chrome, 'orivon://report/problem/ffffffffffffffff')
    const page = await pageAt(app, 'orivon://report/problem/')
    const shown = await previewWhere(page, (report) => report['diagnostics'] !== null)
    expect(await page.inputValue('#report-crash')).toBe('')
    expect(shown['crash']).toBeNull()
    expect(shown['diagnostics']).not.toHaveProperty('problem')
    expect((shown['diagnostics'] as { problems: unknown[] }).problems).toEqual([])
  } finally {
    await closeElectron(app)
    noPackets.dispose()
  }
}, QA_TEST_TIMEOUT_MS)

it('offers a report of the last run\'s fatal error at the next start, with the stack in it', async () => {
  const first = await launch()
  let profile: string | undefined
  try {
    await runCommand(first.chrome, 'report.open')
    const page = await pageAt(first.app, 'orivon://report')
    profile = await first.app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    const exited = new Promise<{ code: number | null, signal: NodeJS.Signals | null }>((resolve) => { first.app.process().once('exit', (code, signal) => { resolve({ code, signal }) }) })
    await page.locator('#report-tests summary').click()
    await page.click('#report-test-main-error')
    expect(await exited).toEqual({ code: 1, signal: null })
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }

  const second = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], reuseProfile: profile, env: { ORIVON_TELEMETRY_URL: ingest.url } })
  try {
    findChrome(second)
    expect(await waitFor(async () => await popoverShown(second, 'overlay=restore'))).toBe(true)
    expect(await waitFor(() => second.windows().some((w) => w.url().includes('overlay=restore') && !w.isClosed()))).toBe(true)
    const bar = second.windows().find((w) => w.url().includes('overlay=restore') && !w.isClosed()) as Page
    await bar.waitForSelector('.restorebar')
    await shoot(bar, 'report-crash-bar')
    await bar.getByRole('button', { name: 'Report the problem' }).click()
    const page = await pageAt(second, 'orivon://report/crash/')
    const shown = await previewWhere(page, (report) => report['crash'] !== null)
    expect(shown['crash']).toMatchObject({ kind: 'main-error', process: 'main', reason: 'uncaught exception' })
    expect(String((shown['crash'] as Record<string, unknown>)['message'])).toContain('thrown on purpose')
    expect(String((shown['crash'] as Record<string, unknown>)['stack'])).toContain('thrown on purpose')
    expect(JSON.stringify(shown['log'])).toContain('uncaught exception')
  } finally {
    await closeElectron(second)
  }
}, QA_TEST_TIMEOUT_MS * 2)

/** Holds the main process's event loop for `ms`, the way a long synchronous job does. */
const stallMain = async (app: App, ms: number): Promise<void> => {
  await app.evaluate((_electron, hold) => { const end = Date.now() + hold; while (Date.now() < end) { /* busy */ } }, ms)
}

it('counts the main process\'s stalls, and words a run the window system ended as the desktop\'s doing at the next start', async () => {
  const first = await launch()
  let profile: string | undefined
  try {
    profile = await first.app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    // The monitor's timer reads a stall up to one tick short, so the hold is a tick past the length that gets a log line.
    await stallMain(first.app, LOGGED_STALL_MS + 2 * STALL_TICK_MS)
    await delay(1200)
    await runCommand(first.chrome, 'report.open')
    const page = await pageAt(first.app, 'orivon://report')
    const stalls = (report: Record<string, unknown>): { over1s: number, over5s: number, longestMs: number } | undefined => (report['diagnostics'] as { browser?: { mainStalls?: { over1s: number, over5s: number, longestMs: number } } } | null)?.browser?.mainStalls
    const counted = await previewWhere(page, (report) => (stalls(report)?.over1s ?? 0) >= 1)
    expect(Object.keys(stalls(counted) ?? {})).toEqual(['over1s', 'over5s', 'longestMs'])
    expect(stalls(counted)?.longestMs).toBeGreaterThanOrEqual(1500)
    expect(stalls(counted)?.over5s).toBeLessThanOrEqual(stalls(counted)?.over1s ?? 0)
    // What the shell does when a window ends with no close: the call is made in the main process, then the process goes without a quit.
    await first.app.evaluate(() => { (globalThis as unknown as { __orivonDevWindowSystemEnd: () => void }).__orivonDevWindowSystemEnd() })
    first.app.process().kill('SIGKILL')
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }

  const second = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], reuseProfile: profile, env: { ORIVON_TELEMETRY_URL: ingest.url } })
  try {
    findChrome(second)
    expect(await waitFor(async () => await popoverShown(second, 'overlay=restore'))).toBe(true)
    expect(await waitFor(() => second.windows().some((w) => w.url().includes('overlay=restore') && !w.isClosed()))).toBe(true)
    const bar = second.windows().find((w) => w.url().includes('overlay=restore') && !w.isClosed()) as Page
    await bar.waitForSelector('.restorebar')
    await bar.waitForFunction(() => document.querySelector('.restore-text')?.textContent !== 'Orivon didn\'t shut down correctly.')
    expect(await bar.textContent('.restore-text')).toBe('The desktop ended Orivon\'s window.')
    expect(await bar.getAttribute('.restore-text', 'title')).toBe('The desktop\'s display server ended its connection to Orivon\'s window, so Orivon could not go on.')
    await shoot(bar, 'report-display-lost-bar')
    await bar.getByRole('button', { name: 'Report the problem' }).click()
    const page = await pageAt(second, 'orivon://report/crash/')
    const shown = await previewWhere(page, (report) => report['crash'] !== null)
    // The kind is one the report server takes; the reason and the words say what happened.
    expect(shown['crash']).toMatchObject({ kind: 'unclean-exit', process: 'main', reason: 'display-lost' })
    const message = String((shown['crash'] as Record<string, unknown>)['message'])
    expect(message).toContain('display server ended its connection to Orivon\'s window')
    expect(message).toMatch(/Before that the main process had stalled (once|\d+ times) for 1 s or more, the longest for \d+\.\d s\./)
    // The log is the dead run's own: the stall and the end are in it.
    expect(JSON.stringify(shown['log'])).toContain('The main process did not answer for about')
    expect(JSON.stringify(shown['log'])).toContain('The window was ended without a close')
    expect(await page.locator('#report-crash option:checked').textContent()).toMatch(/^The desktop's display server ended Orivon's window: /)
  } finally {
    await closeElectron(second)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('records a .eth page that did not open, as an outcome, with no name in the technical details', async () => {
  const { app, chrome } = await launch({ env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'listed-fixture.eth': 'ipfs://bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy' }) } })
  try {
    await clickAddressBarRetrying(chrome, 'https://unlisted-name.eth/')
    expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('https://unlisted-name.eth'))), 'the error page did not load').toBe(true)
    const failed = app.windows().find((w) => w.url().startsWith('https://unlisted-name.eth')) as Page
    await failed.waitForSelector('h1')
    await runCommand(chrome, 'report.open')
    const page = await pageAt(app, 'orivon://report')
    const loads = (report: Record<string, unknown>): Array<{ namespace: string, outcome: string }> => (report['diagnostics'] as { loads?: Array<{ namespace: string, outcome: string }> } | null)?.loads ?? []
    const failedEth = (load: { namespace: string, outcome: string }): boolean => load.namespace === '.eth' && load.outcome === 'failed'
    const shown = await previewWhere(page, (report) => loads(report).some(failedEth))
    expect(loads(shown).filter(failedEth).length).toBeGreaterThan(0)
    expect(JSON.stringify(shown['diagnostics'])).not.toContain('unlisted-name')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
