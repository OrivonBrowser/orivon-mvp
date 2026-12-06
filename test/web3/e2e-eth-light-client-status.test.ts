// The Helios package's Ethereum node row, live in the Available networks popup's integration card (its words are the Integrations page's own health words): it reads Off, with
// the reason, when a run switches the package off; Failing, with the reason, when no beacon API can be reached, and then offers a report that opens the report page at that problem; and a
// host process that dies is replaced, the card recovering. The package's host starts only once a .eth address is needed, so each run types one.
// Hermetic: HERMETIC_RESOLVER makes every mainnet name unresolvable, which is what forces the failure without contacting anything.
import { afterAll, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import type { ElectronApplication, Page } from 'playwright'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function openNetworks (app: ElectronApplication): Promise<Page> {
  await waitFor(async () => await shellWindowCount(app) === 2)
  const chrome = findChrome(app)
  await waitForAddressBarStable(chrome)
  await chrome.click('#networks-btn')
  let panel: Page | undefined
  await waitFor(() => { panel = app.windows().find((w) => w.url().endsWith('/renderer/networks/index.html')); return panel !== undefined })
  if (panel === undefined) throw new Error('the Available networks popup did not open')
  return panel
}

/** The package's card as the popup draws it: the words of the row's health, and whether it offers a report. */
async function heliosCard (panel: Page): Promise<{ drawn: boolean, state: string, report: boolean }> {
  return await evaluateRetrying(panel, () => {
    // The row id is `<origin>#<declaration id>`, and the package's origin is its own address.
    const card = document.querySelector('.integration-card[data-id^="https://helios.orivon.eth#"]')
    const report = card?.querySelector<HTMLButtonElement>('.card-report')
    return { drawn: card !== null, state: card?.querySelector('.card-state')?.textContent ?? '', report: report !== null && report !== undefined && !report.hidden }
  })
}

/** Types a .eth name into the address bar without pressing Enter, which is what starts the verifier host ahead of the request. */
async function typeEthAddress (app: ElectronApplication): Promise<void> {
  const chrome = findChrome(app)
  await chrome.click('#address')
  await chrome.fill('#address', 'status-check.eth')
}

/** The package's host process: the host of an integration is a utility process named after it. */
async function hostPid (app: ElectronApplication): Promise<number | undefined> {
  return await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().find((m) => m.type === 'Utility' && /helios/i.test(m.name ?? ''))?.pid)
}

it('shows the Helios row off, with the reason, when the run switches the package off, while no host runs for it', async () => {
  await runPhase('light-client-off', async (check) => {
    const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
    try {
      await waitFor(async () => await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      const idleBefore = await hostPid(app) === undefined
      check('no host of the package runs before a .eth address is opened', idleBefore)
      await typeEthAddress(app)
      const panel = await openNetworks(app)
      const off = await waitFor(async () => /^Off\b/.test((await heliosCard(panel)).state), 15_000)
      const shown = await heliosCard(panel)
      check(`switched off for the test run, the card says Off (${JSON.stringify(shown)})`, off && shown.drawn && !shown.report)
      const stayed = await hostPid(app) === undefined
      check('and the package starts no host while it is off', stayed)
      expect([off, idleBefore, stayed]).toEqual([true, true, true])
    } finally {
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    }
  })
}, 120_000)

/**
 * A checkpoint an hour old in the test's own profile, so the light client
 * starts, and fails, however long ago the release's checkpoint was taken.
 * Its root is never checked against anything: no beacon API is reachable.
 */
async function seedFreshCheckpoint (profile: string): Promise<void> {
  await mkdir(join(profile, 'verifier'), { recursive: true })
  await writeFile(join(profile, 'verifier', 'checkpoint.json'), JSON.stringify({ root: `0x${'1'.repeat(64)}`, timestamp: Math.floor(Date.now() / 1000) - 3600 }))
}

it('says the row is not working when the package\'s host process dies, and recovers once the host is restarted', async () => {
  await runPhase('light-client-down', async (check) => {
    const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { ORIVON_ETH_LIGHT_CLIENT: 'on' }, seedProfile: seedFreshCheckpoint })
    try {
      await waitFor(async () => await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      await typeEthAddress(app)
      const panel = await openNetworks(app)
      const pidReady = await waitFor(async () => await hostPid(app) !== undefined, 15_000)
      const pid = await hostPid(app)
      check(`the package's host is running as a utility process (pid ${String(pid)})`, pidReady && pid !== undefined)
      if (pid === undefined) throw new Error('no host process found for the package')
      process.kill(pid, 'SIGKILL')
      const down = await waitFor(async () => /^(Failing|Starting)\b/.test((await heliosCard(panel)).state), 10_000)
      check(`killing it changes the card's words, pushed while the popup is open (${JSON.stringify(await heliosCard(panel))})`, down)
      const back = await waitFor(async () => await hostPid(app) !== undefined && (await hostPid(app)) !== pid, 30_000)
      check('the browser starts the host again', back)
      expect([down, back]).toEqual([true, true])
    } finally {
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    }
  })
}, 120_000)

it('shows the Helios row failing, and why, when no beacon API can be reached', async () => {
  await runPhase('light-client-failed', async (check) => {
    const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { ORIVON_ETH_LIGHT_CLIENT: 'on' }, seedProfile: seedFreshCheckpoint })
    try {
      const panel = await openNetworks(app)
      const quiet = await waitFor(async () => (await heliosCard(panel)).drawn && !/^Failing\b/.test((await heliosCard(panel)).state), 15_000)
      const quietShown = await heliosCard(panel)
      check(`before any .eth address, the card does not say Failing (${JSON.stringify(quietShown)})`, quiet && !quietShown.report)
      await typeEthAddress(app)
      const opened = await openNetworks(app)
      const failed = await waitFor(async () => /^Failing: .+/.test((await heliosCard(opened)).state), 45_000)
      const shown = await heliosCard(opened)
      check(`the card says Failing with a reason (${JSON.stringify(shown)})`, failed && shown.report)
      const red = await waitFor(async () => (await findChrome(app).locator('#networks-btn .networks-dot').getAttribute('data-dot')) === 'red', 10_000)
      check('and the dot on the toolbar button turns red: a node the person switched on failed', red)
      expect([quiet, failed, red]).toEqual([true, true, true])
    } finally {
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    }
  })
}, 120_000)

it('offers a report of the failure on the card, and opens the report page at that problem', async () => {
  await runPhase('light-client-report', async (check) => {
    const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { ORIVON_ETH_LIGHT_CLIENT: 'on' }, seedProfile: seedFreshCheckpoint })
    try {
      const panel = await openNetworks(app)
      const quiet = await waitFor(async () => (await heliosCard(panel)).drawn, 15_000)
      check('before it fails, no card offers a report', quiet && await panel.locator('.card-report:visible').count() === 0)
      await typeEthAddress(app)
      const opened = await openNetworks(app)
      const failed = await waitFor(async () => /^Failing: .+/.test((await heliosCard(opened)).state), 45_000)
      const link = opened.locator('.integration-card[data-id^="https://helios.orivon.eth#"] .card-report')
      check('the failing card offers "Report this problem", and no other card does', failed && await link.isVisible() && await link.textContent() === 'Report this problem' && await opened.locator('.card-report:visible').count() === 1)
      await link.click()
      expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://report') && !w.isClosed()), 15_000)).toBe(true)
      const report = app.windows().find((w) => w.url().startsWith('orivon://report') && !w.isClosed()) as Page
      await report.waitForSelector('#report-what')
      const noted = /^orivon:\/\/report\/problem\/([0-9a-f]{16})\/?$/.exec(report.url())?.[1]
      check(`the report opens at a problem noted for it (${report.url()})`, noted !== undefined)
      const chosen = await waitFor(async () => (await report.inputValue('#report-crash')) === noted, 10_000)
      const label = await report.locator('#report-crash option:checked').textContent() ?? ''
      check(`and that problem is the one chosen on the form (${label})`, chosen && /helios/i.test(label))
      const gone = await waitFor(() => !app.windows().some((w) => w.url().endsWith('/renderer/networks/index.html') && !w.isClosed()), 10_000)
      check('the popup gives way to the report', gone)
      expect([quiet, failed, chosen, gone]).toEqual([true, true, true, true])
    } finally {
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    }
  })
}, 120_000)
