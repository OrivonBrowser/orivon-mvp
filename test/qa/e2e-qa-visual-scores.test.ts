// Visual QA of what the score providers add where a person reads a page's level: the site info header, which says in amber
// that one of three providers judged another level, the Web3 Score page that lists every provider's verdict, and the Scores
// list on orivon://settings/integrations that leads with the mixing switch. Light and dark, audited, compared with a machine-local
// pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { openIntegrations } from '../support/integrations-page-support.js'
import { selfSigned } from '../support/self-signed.js'
import { startSite } from '../web3/score-provider-support.js'
import { seedProviders, startProvider } from '../integrations/score-providers-support.js'
import { closeSiteInfo, openSiteInfo } from '../integrations/use-support.js'

/** The address text of a fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
/** The key popup's title names the fixture site's random port. */
const POPUP_ORIGIN: Rect = { x: 224, y: 86, width: 370, height: 22 }
/** The Web3 Score page's line that names the provider's address, where its random port is, once the page is whole under the popup's top. */
const PROVIDER_URL: Rect = { x: 224, y: 456, width: 370, height: 22 }

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, size?: { width: number, height: number }): Promise<void> {
  await prepareWindow(app, size)
  checkState(check, await captureState(app, name, spec))
}

/** A page three providers judge: the first and the third at Level 4, the second at Level 2. */
const MIXED = 'sha256:' + '7a'.repeat(32)
const MIXED_NAMES = ['Orion', 'Kann', 'Mira']

for (const scheme of SCHEMES) {
  it(`the site info header says in amber that one of three providers judged another level, the Web3 Score page lists the three, and Scores leads with the mixing switch (${scheme})`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-score-visual-'))
    const tls = selfSigned(dir, ['127.0.0.1'])
    const providers = [await startProvider(tls, 'Orion', { [MIXED]: 4 }), await startProvider(tls, 'Kann', { [MIXED]: 2 }), await startProvider(tls, 'Mira', { [MIXED]: 4 })]
    const site = await startSite('Mixed fixture', MIXED)
    const { app, chrome } = await launchShell({
      scheme,
      args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
      env: { ORIVON_DEV_ORIGINS: '1' },
      seedProfile: (profile: string) => { seedProviders(profile, providers, MIXED_NAMES) }
    })
    try {
      await runPhase('visual states of three providers that do not agree', async (check) => {
        await visit(app, chrome, `http://127.0.0.1:${String(site.port)}/`)
        check('the shield paints the first provider\'s Level 4', await waitFor(async () => await chrome.evaluate(() => document.querySelector('#web3-score-btn .web3-shield')?.getAttribute('data-level') === '4')))
        const popup = await openSiteInfo(app, chrome)
        await popup.waitForSelector('#main-page .mix-differs')
        check('the header says in amber that 1 of 3 says L2', await popup.locator('#main-page .mix-differs').textContent() === '1 of 3 says L2')
        await popup.mouse.move(1, 1)
        await state(check, app, `site-info-score-disagreement-${scheme}`, {
          expected: 'The key popup over a page rated Level 4 by the first of three providers. The connection row carries a small amber chip reading "1 of 3 says L2" between "Website L4" and "Delivery D1"; the shield is green.',
          action: 'Installed three Web3 Score providers that rate one page Level 4, Level 2 and Level 4, visited the page in developer mode and opened the key.',
          ignore: [FIXTURE_ADDRESS, POPUP_ORIGIN]
        })
        await popup.click('.connection-row')
        await popup.waitForSelector('.provider-list')
        await popup.locator('.provider-list').scrollIntoViewIfNeeded()
        await popup.mouse.move(1, 1)
        const listed = await popup.locator('.provider-row').evaluateAll((rows) => rows.map((each) => `${each.querySelector('.provider-name')?.textContent ?? ''}${each.querySelector('.provider-first') === null ? '' : '*'}: ${each.querySelector('.provider-says')?.textContent ?? ''}`).join('|'))
        check('three providers are listed in the person\'s order, the first marked', listed === 'Orion*: Level 4|Kann: Level 2|Mira: Level 4', listed)
        await state(check, app, `site-info-score-providers-${scheme}`, {
          expected: 'The Web3 Score page, the popup as tall as the window allows, with its "Every provider" list in view under the Developer mode note and the observed-level lines: three rows in the person\'s order, Orion with a "first" tag saying Level 4, Kann saying Level 2 and Mira saying Level 4, each with its own shield.',
          action: 'Pressed the connection row to open the Web3 Score page.',
          ignore: [FIXTURE_ADDRESS, PROVIDER_URL]
        })
        await closeSiteInfo(app, popup)
        const page = await openIntegrations(app, chrome, '/type/web3-score')
        await page.waitForSelector('.scores-header')
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-scores-${scheme}`, {
          expected: 'The Scores page: under the title with its count and the line, a PATH strip reading "You open a site", then Orion (lit), Kann and Mira, then "shows the mark it gives". Below it two columns. At the left, a "Mix several providers" panel with its switch on and the line that the first provider that answers sets the level, and a "Providers, in the order they are asked" panel with "4 providers" at its right, Orion, Kann and Mira working and Attila off as raised cards. Under the name of each working provider is a "Use its block list" checkbox, checked, in smaller dim text, apart from the provider\'s on/off switch at the right. At the right, a "What you see beside an address" panel with the six marks (Web2, Web2.5 for Level 2, Web2.5 for Level 3, Web3, Web?, Unprotected) each beside what it means.',
          action: 'Opened orivon://settings/integrations on Scores.'
        })
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, document.querySelector('.content')?.scrollHeight ?? 0) })
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-scores-end-${scheme}`, {
          expected: 'The end of the Scores page. At the left, under the foot of the "Mix several providers" panel, the "Providers, in the order they are asked" panel with "4 providers" at its right and four raised cards: Orion, Kann and Mira working, each with its switch on and a checked "Use its block list", then Attila off with its switch off. Under the cards a "Back to built-in" link and, in dim text, the line that providers are asked from the top and how to move one. At the right, the "What you see beside an address" panel ending with the red "Unprotected" mark and its line.',
          action: 'Scrolled the Scores page to its end.'
        })
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, 0) })
        await page.mouse.move(690, 8)
        await state(check, app, `integrations-scores-narrow-${scheme}`, {
          expected: 'The Scores page at 700 by 800, in one column under the Settings strip: the title SCORES with its count and glyph and "Add from a site..." at its right, the line under it, the PATH strip wrapped onto two lines ("You open a site", Orion lit, Kann and Mira on the first, "shows the mark it gives" on the second), the "Mix several providers" panel with its switch at the right, and the top of the providers panel with "4 providers" at its right. Nothing is cut or overlaps.',
          action: 'Shrank the window to 700 by 800 with the Scores page open.'
        }, { width: 700, height: 800 })
      })
    } finally {
      await closeElectron(app)
      for (const { server } of [...providers, site]) await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
      rmSync(dir, { recursive: true, force: true })
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}
