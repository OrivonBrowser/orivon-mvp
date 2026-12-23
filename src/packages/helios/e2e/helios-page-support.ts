// What the Helios package's specs share: opening the package's own page (`orivon://integrations/GUI/orivon.helios`), drawn, where the person chooses the servers each chain's light client asks,
// and reading what that page keeps. The page's form for a chain has its ids prefixed with the chain (`#gnosis-servers`, `#gnosis-own`, `input[name=gnosis-choice]`, `#gnosis-rpcs`, `#gnosis-beacon`,
// `#gnosis-problem`, `#gnosis-saved`), and Ethereum's the same with `ethereum-`.
import type { ElectronApplication, Page } from 'playwright'
import { drawnPage, openPackagePage } from '../../../../test/support/package-gui-support.js'
import { readReportPreview } from '../../../../test/support/report-preview.js'
import { findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { HELIOS_APP_ID, HELIOS_GUI, HELIOS_ORIGIN } from '../integration/declaration.js'
import { settingsKeyOf } from '../integration/servers.js'
import type { ServerChain } from '../integration/servers.js'

/** The address the package's own page is served at. */
export const HELIOS_PAGE_URL = `${HELIOS_ORIGIN}/${HELIOS_GUI}`

/** The package's page, open and drawn once the form of `chain` is on it. */
export async function openHeliosPage (app: ElectronApplication, chain: ServerChain): Promise<Page> {
  await openPackagePage(app, findChrome(app), HELIOS_APP_ID)
  let drawn: Page | undefined
  await waitFor(() => { drawn = drawnPage(app, HELIOS_PAGE_URL); return drawn !== undefined }, 30_000)
  if (drawn === undefined) throw new Error('the Helios package page was not drawn')
  await drawn.waitForSelector(`#${chain}-servers`)
  return drawn
}

/** What the page's storage holds for `chain`'s choice, as the text it was saved as, or null when nothing was saved. */
export async function savedChoice (page: Page, chain: ServerChain): Promise<string | null> {
  return await page.evaluate((key) => window.localStorage.getItem(key), settingsKeyOf(chain))
}

/** The words the page shows, which hold no text of a field: a field's value is not text of the page, and a whole address is only ever in the person's own field. */
export async function shownWords (page: Page): Promise<string> {
  return await page.locator('body').innerText()
}

/** The text of the report the person would send now, its plain words with it, looked at again until it says `said` (or for `withinMs`): a report is the browser as it stands when its page opens. */
export async function reportSaying (app: ElectronApplication, said: RegExp, withinMs = 30_000): Promise<string> {
  let text = ''
  await waitFor(async () => {
    const open = (): Page | undefined => app.windows().find((w) => w.url().startsWith('orivon://report') && !w.isClosed())
    for (let stale = open(); stale !== undefined; stale = open()) await stale.close()
    await findChrome(app).evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
    await waitFor(() => open() !== undefined)
    const page = open() as Page
    await page.waitForSelector('#report-what')
    await waitFor(async () => { text = (await readReportPreview(page)).text; return text !== '' }, 10_000)
    text += await page.locator('#report-plain').textContent().catch(() => '') ?? ''
    return said.test(text)
  }, withinMs)
  return text
}

/** `reportSaying` a measured clock that is off. */
export async function reportStatingTheClock (app: ElectronApplication): Promise<string> {
  return await reportSaying(app, /Clock: \d+ s (behind|ahead of)/)
}
