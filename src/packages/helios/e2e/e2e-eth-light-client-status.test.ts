// The Helios package's Ethereum node row, live in the Available networks popup: the popup draws an integration card only for a row that fails or waits, so a row switched off for the run has
// no card and starts no host; a row whose client cannot reach a beacon API has a Failing card (its words are the Integrations page's own health words) with the reason, which offers a report
// that opens the report page at that problem; and a host that dies is replaced. The package's host is a hidden page that starts with the first call its codes get, which the load of a .eth
// name makes: typing the name only wakes the verifier host, which runs no Ethereum client, so each run opens one with Enter.
// Hermetic: HERMETIC_RESOLVER makes every mainnet name unresolvable, which is what forces the failure without contacting anything.
import { afterAll, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assertNoElectronSurvivors, launchElectron } from '../../../../test/support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, evaluateRetrying, findChrome, HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { seamRaw } from '../../../../test/integrations/channel-support.js'
import type { ElectronApplication, Page } from 'playwright'

const HELIOS_ORIGIN = 'https://helios.orivon.eth'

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

const popupOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().endsWith('/renderer/networks/index.html') && !w.isClosed())

/** The popup open now: opened again when the load of a name, which gives the page focus, closed it. */
async function popupNow (app: ElectronApplication): Promise<Page> {
  return popupOf(app) ?? await openNetworks(app)
}

/** The package's card in the popup open now, which a poll reopens when it was closed between two reads. */
async function heliosCardNow (app: ElectronApplication): Promise<{ drawn: boolean, state: string, report: boolean }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await heliosCard(await popupNow(app))
    } catch (error) {
      if (!/closed/i.test(String(error))) throw error
    }
  }
  return { drawn: false, state: '', report: false }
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

/** Opens a .eth name in the tab: its load is what makes the package's first call, so its host starts. */
async function openEthAddress (app: ElectronApplication): Promise<void> {
  await clickAddressBarRetrying(findChrome(app), 'status-check.eth')
}

/** The package's host process: the host of a package that runs as a page is the renderer of its hidden page, at the package's own address. Zero while the renderer is being made or has ended. */
async function hostPid (app: ElectronApplication): Promise<number | undefined> {
  const hosts = await seamRaw<Array<{ readonly url: string, readonly pid: number }>>(app, 'hosts')
  return hosts.find((host) => (host.url === HELIOS_ORIGIN || host.url.startsWith(`${HELIOS_ORIGIN}/`)) && host.pid > 0)?.pid
}

/** The state the profile's file holds for each row the package adds. */
async function heliosRowStates (app: ElectronApplication): Promise<string[]> {
  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  return readInstalledEntries(userData).filter((entry) => entry.origin === HELIOS_ORIGIN).map((entry) => entry.state)
}

it('has the Helios row off, with no card in the popup and no host, when the run switches the package off', async () => {
  await runPhase('light-client-off', async (check) => {
    const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
    try {
      await waitFor(async () => await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      const idleBefore = await hostPid(app) === undefined
      check('no host of the package runs before a .eth address is opened', idleBefore)
      const off = await waitFor(async () => { const states = await heliosRowStates(app); return states.length > 0 && states.every((state) => state === 'off') }, 15_000)
      check(`switched off for the test run, every row the package added is off (${JSON.stringify(await heliosRowStates(app))})`, off)
      await openEthAddress(app)
      const panel = await openNetworks(app)
      // A row that is off neither fails nor waits, which is what the popup draws a card for: it has none.
      await delay(ABSENCE_SETTLE_MS)
      const shown = await heliosCard(panel)
      check(`the popup draws no card for it (${JSON.stringify(shown)})`, !shown.drawn)
      const stayed = await hostPid(app) === undefined
      check('and the package starts no host while it is off, though a .eth name was opened', stayed)
      expect([off, idleBefore, !shown.drawn, stayed]).toEqual([true, true, true, true])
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
      await openEthAddress(app)
      const pidReady = await waitFor(async () => await hostPid(app) !== undefined, 30_000)
      const pid = await hostPid(app)
      check(`the package's host is running, as the renderer of its hidden page (pid ${String(pid)})`, pidReady && pid !== undefined)
      if (pid === undefined) throw new Error('no host process found for the package')
      await popupNow(app)
      // One crash is one strike and three inside ten minutes make a row failing, so a row reads as not working after a kill only through what its page had said: a standing report that its
      // client could not start is kept through the restart and dropped when the new document is up. The kill therefore waits for that report, which is the row Failing before the host dies.
      const reported = await waitFor(async () => /^Failing: .+/.test((await heliosCardNow(app)).state), 45_000)
      check(`before the host dies, the page has told the browser its client could not start, and the card says Failing (${JSON.stringify(await heliosCardNow(app))})`, reported)
      process.kill(pid, 'SIGKILL')
      const down = await waitFor(async () => /^(Failing|Starting)\b/.test((await heliosCardNow(app)).state), 10_000)
      check(`killing it changes the card's words, pushed while the popup is open (${JSON.stringify(await heliosCardNow(app))})`, down)
      const back = await waitFor(async () => await hostPid(app) !== undefined && (await hostPid(app)) !== pid, 30_000)
      check('the browser starts the host again', back)
      expect([down, back]).toEqual([true, true])
    } finally {
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    }
  })
}, 120_000)

it('[app:integration-says-what-is-wrong-now] shows the Helios row failing, and why, when no beacon API can be reached', async () => {
  await runPhase('light-client-failed', async (check) => {
    const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { ORIVON_ETH_LIGHT_CLIENT: 'on' }, seedProfile: seedFreshCheckpoint })
    try {
      const panel = await openNetworks(app)
      // A row that works, starts or idles has no card: the popup draws one only for a row that fails or waits.
      await delay(ABSENCE_SETTLE_MS)
      const quietShown = await heliosCardNow(app)
      const quiet = !quietShown.drawn
      check(`before any .eth address, the popup draws no card for the package (${JSON.stringify(quietShown)})`, quiet)
      await openEthAddress(app)
      const failed = await waitFor(async () => /^Failing: .+/.test((await heliosCardNow(app)).state), 45_000)
      const shown = await heliosCardNow(app)
      check(`the card says Failing with a reason (${JSON.stringify(shown)})`, failed && shown.report)
      // The dot is red for a node card that failed and for an integration card that says Failing, a package's row among them.
      const red = await waitFor(async () => (await findChrome(app).locator('#networks-btn .networks-dot').getAttribute('data-dot')) === 'red', 10_000)
      check('and the dot on the toolbar button turns red while the failing card shows', red)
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
      await delay(ABSENCE_SETTLE_MS)
      const quiet = !(await heliosCardNow(app)).drawn
      check('before it fails, the package has no card and no card offers a report', quiet && await panel.locator('.card-report:visible').count() === 0)
      await openEthAddress(app)
      const failed = await waitFor(async () => /^Failing: .+/.test((await heliosCardNow(app)).state), 45_000)
      const opened = await popupNow(app)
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
