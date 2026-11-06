// Visual QA of the Health view of orivon://integrations: a card for the IPFS node switched Off in Loading, for an installed
// integration that cannot answer (with the built-in it can be put back for), and for rows Orivon turned off (with Remove and
// the reason), and for a list another version wrote that Orivon keeps as it is (a banner over the view and a card with the
// way out), each in light and in dark, audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, CODE, MINE, SITE, describeBuiltIns, installedRow, openIntegrations, redraw, seedInstalled, turnOff } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** An installed node that calls a code nothing answers, put first so the browser's own can be put back above it. */
const NEEDY: Integration = { type: 'network-node', id: 'needy', name: 'Price desk', codes: [CODE], uses: [{ code: 'XMR_0_1', why: 'Pays in Monero' }] }
const NEEDY_ID = `${SITE}#needy`

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

const cardIds = async (page: Page): Promise<string[]> => await page.locator('.health-card').evaluateAll((all) => all.map((each) => (each as HTMLElement).dataset['id'] ?? ''))

const request = async (page: Page, domain: string, command: object): Promise<unknown> =>
  await page.evaluate(async ([name, body]) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request(name as string, body), [domain, command] as const)

for (const scheme of SCHEMES) {
  it(`orivon://integrations/health has a card for what is not working, with what can be done about it (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(NEEDY, CODE)]) } })
    try {
      await runPhase('visual state of the Health view with cards', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/health')
        await request(page, 'integrations', { type: 'move', id: NEEDY_ID, key: CODE, toIndex: 0 })
        await request(page, 'integrations', { type: 'arrangeLoading', rows: [{ id: 'ipfs-node', mode: 'off' }] })
        check('the installed integration and the IPFS node have a card', await waitFor(async () => {
          const ids = await cardIds(page)
          return ids.includes(NEEDY_ID) && ids.includes('builtin:ipfs-node')
        }))
        await page.evaluate(() => { window.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-${scheme}`, {
          expected: 'orivon://integrations/health is open: the Integrations header, the types down the left with "Health" selected and an amber dot after its name, and on the right the heading "Health" with the grey line "What is not working, and what you can do about it." Under it a column of framed cards, one under another with the same width. Each card has a round letter tile at the left, then the name in bold ("Orivon\'s IPFS node", "Price desk") with a small grey line beside it ("Network node · Built in", "Network node · site.example"), under it a status line with an amber dot: "Needs setup: Turned off in Integrations, under Loading" for the node and "Needs setup: no provider of XMR_0_1" for the Price desk, and under that small buttons. The IPFS node has one button, "Details". The Price desk has two, "Details" and "Use the built-in instead". Other built-in integrations of this computer may have cards of their own. No card has a switch. Cards share the same left and right edges, the words are whole and nothing overlaps or is cut.',
          action: 'Described three built-ins for one code, started with an installed integration that calls a code nobody answers, moved it to the top of its list, switched the IPFS node row Off in the load order and opened orivon://integrations/health.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://integrations/health reads what Orivon turned off with its reason and a Remove only for what is installed (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(MINE, CODE)]) } })
    try {
      await runPhase('visual state of the Health view with rows Orivon turned off', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/health')
        await turnOff(app, { [`${SITE}#mine`]: 'It sent addresses away.', 'builtin:beta-feed': 'Its provider was compromised.' })
        await redraw(page)
        check('both rows have a card', await waitFor(async () => {
          const ids = await cardIds(page)
          return ids.includes(`${SITE}#mine`) && ids.includes('builtin:beta-feed')
        }))
        await page.evaluate(() => { window.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-turned-off-${scheme}`, {
          expected: 'orivon://integrations/health is open with "Health" selected and an amber dot after its name. The first two cards, in full-strength text, are the rows Orivon turned off: "My feed" ("Network node · site.example") reads "Turned off by Orivon: It sent addresses away." and has the buttons "Details" and a small red-outlined "Remove"; "Beta feed" ("Network node · Built in") reads "Turned off by Orivon: Its provider was compromised." and has only "Details". Each status line has a grey dot, never green, and no card has a switch. Other built-in integrations of this computer may have cards after these. Cards share the same left and right edges, the words wrap inside the card and nothing overlaps or is cut.',
          action: 'Described three built-ins for one code, started with an installed integration for it, opened orivon://integrations/health and marked the second built-in and the installed integration as turned off by Orivon.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://integrations/health says a list another version wrote is kept as it is, over the view and in a card with the way out (${scheme})`, async () => {
    const newer = (dir: string): void => {
      mkdirSync(join(dir, 'integrations'), { recursive: true })
      writeFileSync(join(dir, 'integrations', 'installed.json'), JSON.stringify({ version: 2, entries: [{ id: `${SITE}#newer`, origin: SITE, future: true }] }))
    }
    const { app, chrome } = await launchShell({ scheme, seedProfile: newer })
    try {
      await runPhase('visual state of the Health view with a list kept as it is', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/health')
        check('the card of the kept list is drawn', await waitFor(async () => (await cardIds(page)).includes('blocked')))
        await page.evaluate(() => { window.scrollTo(0, 0) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-health-list-kept-${scheme}`, {
          expected: 'orivon://integrations/health is open with "Health" selected and an amber dot after its name. Above the heading "Health" a red-tinted banner spans the width of the page and reads in whole words: "Orivon cannot use the list of integrations you installed (integrations/installed.json): another version of Orivon wrote it, or it cannot be read. Orivon leaves it as it is and writes nothing over it, so no integration is added, changed or removed until then. To go on, open the version of Orivon that wrote it, or quit Orivon, move integrations/installed.json out of the profile folder to start with a new one, and start Orivon again." Under the heading and the grey line "What is not working, and what you can do about it." one framed card has a round tile at the left, the bold title "Your integrations are kept as they are", an amber dot with the same words, and one small button "Report this problem". No line says "Everything is working." and no card has a switch. The words wrap inside the banner and the card, with the same left and right edges, and nothing overlaps or is cut.',
          action: 'Started a profile whose integrations/installed.json is a version-2 list this build does not read, described three built-ins in memory and opened orivon://integrations/health.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
