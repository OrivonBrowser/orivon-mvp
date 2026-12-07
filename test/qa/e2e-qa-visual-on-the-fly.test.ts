// Visual QA of what an integration a site runs for itself draws: the missing-provider sheet that lists the site's own copy first and
// selected, and the site info popover's Uses page that says such an integration runs only on that site. Each state is audited in light
// and in dark, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report
// lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit, type FixtureServer } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { useEngineSource } from '../../src/main/browsing/search-engines.js'
import { missingProviderQuestion } from '../../src/main/consent/missing-provider-sheet.js'
import type { Integration } from '../../src/contracts/index.js'
import { askUseTracked, closeSiteInfo, NAMED_HOST_RULES, openSiteInfo, registerBareSite, startAppServer, underName } from '../integrations/use-support.js'

/** The address text of a fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
/** The address text of the site on a mapped name: its port changes on every run. */
const NAMED_ADDRESS: Rect = { x: 240, y: 44, width: 300, height: 24 }
const OWN_ENTRY = 'Use the site\'s own Atlas price feed'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

let server: FixtureServer
beforeAll(async () => {
  server = await startServer((_req, res) => {
    html(res, '<!doctype html><meta charset="utf-8"><title>Fixture page</title><body style="font:16px sans-serif;margin:32px"><h1>Fixture page</h1><p>Plain content served from 127.0.0.1.</p>')
  })
})
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** The panel's card sits whole inside its own view: nothing is clipped at an edge and nothing scrolls. */
async function panelFits (panel: Page): Promise<{ fits: boolean, detail: string }> {
  const m = await panel.evaluate(() => {
    const card = (document.querySelector('.q') as HTMLElement).getBoundingClientRect()
    const root = document.documentElement
    return { left: card.left, top: card.top, right: window.innerWidth - card.right, bottom: window.innerHeight - card.bottom, scrolls: root.scrollHeight > root.clientHeight || root.scrollWidth > root.clientWidth }
  })
  return { fits: m.left >= 0 && m.top >= 0 && m.right >= 0 && m.bottom >= 0 && !m.scrolls, detail: JSON.stringify(m) }
}

for (const scheme of SCHEMES) {
  it(`the missing-provider sheet lists the site's own integration first and selected, with where it runs and its score (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    // The sheet looks for a provider in the Web3 search engine the person has open, which the running browser reads from its registry; this process builds the question,
    // so it is handed the one engine the search package carries for the Web3, the way the registry hands the browser its own.
    const handBack = useEngineSource({ web2: () => [], web3: () => [{ id: 'https://search-engines.orivon.eth#explore', label: 'Explore', template: 'ipfs://explore.orivonstack.eth/#/search?q=%s' }] })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the missing-provider sheet with the site\'s own integration', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        // The site as the running browser names it: a bare name, as in the missing-provider state of the Integrations visual spec.
        const request = { code: 'BTC_NET_0_1', title: 'Bitcoin network', origin: 'bisq.eth', isPrivate: false }
        const own = { option: { id: 'on-the-fly-0', message: OWN_ENTRY, detail: 'runs only inside bisq.eth · Score L3', score: 3 as const }, preselected: true, choose: () => {} }
        await askDevQuestion(app, missingProviderQuestion(request, [own]))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the site\'s own integration comes first and is the one selected, then Explore and Not now', said.options.join('|') === `${OWN_ENTRY}|Look for one in Explore|Not now` && said.picked === OWN_ENTRY, JSON.stringify(said))
        check('it says where it runs, and carries a shield', (await panel.locator('.q-option[data-option="on-the-fly-0"] .q-option-detail').textContent())?.startsWith('runs only inside bisq.eth') === true && await panel.locator('.q-option[data-option="on-the-fly-0"] .q-badge').count() === 1)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `missing-provider-sheet-site-own-${scheme}`, {
          expected: 'A question panel floats under the address pill. Its heading reads "bisq.eth needs Bitcoin network (BTC_NET_0_1). Your browser has none yet." and under it three radio rows: "Use the site\'s own Atlas price feed" first, with the dim line "runs only inside bisq.eth · Score L3" under it and a small shield at the right in the colour of its level, then "Look for one in Explore" with its dim line and "Not now". The first row is the one filled and outlined with the faint accent wash; Not now is not selected. Cancel and Continue sit at the bottom. Nothing is cut or scrolled.',
          action: 'Asked the panel the question the missing-provider sheet draws when the site brings an integration of its own for the code, through the test hook.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Continue')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Continue answers with the site\'s own integration', (await devQuestionResults(app))[0]?.option === 'on-the-fly-0')
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      handBack()
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Uses page says an integration a site runs for itself runs only on that site, and offers to add it to the browser (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, args: [NAMED_HOST_RULES] })
    const served = await startAppServer()
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of a site\'s own integration among what it brings', async (check) => {
        const site = underName(served)
        await registerBareSite(app, site.origin, 'visual-brings-own', [
          { type: 'network-node', id: 'price', name: 'Atlas price feed', codes: ['BTC_PRICE_0_1'], entry: 'price.html', onTheFly: true },
          { type: 'search', id: 'find', name: 'Atlas search', url: 'https://search.example/?q=%s' }
        ] as Integration[])
        const view = await visit(app, chrome, `${site.origin}/`)
        const score = askUseTracked(site, view, ['WEB3_SCORE_0_1'])
        await waitQuestion(app)
        await answerQuestion(app, 'Allow on this site')
        await score.outcome
        const popup = await openSiteInfo(app, chrome)
        await popup.click('#uses-summary')
        await popup.waitForSelector('#brings-list')
        await popup.mouse.move(1, 1)
        const brings = await popup.locator('#brings-list .brings-row').evaluateAll((rows) => rows.map((row) => `${row.querySelector('.brings-name')?.textContent ?? ''}${row.querySelector('.brings-type')?.textContent ?? ''}${row.querySelector('.brings-scope')?.textContent ?? ''}|${row.querySelector('.brings-add')?.textContent ?? ''}`))
        check(`the feed names its code and where it runs, beside a search engine that does not (${JSON.stringify(brings)})`, brings.join('/') === 'Atlas price feed · BTC_PRICE_0_1 · runs only on this site|Add to browser/Atlas search · search|Add to browser')
        await state(check, app, `site-info-brings-its-own-onthefly-${scheme}`, {
          expected: 'The site info popup under the key button is open on its Uses page: the back arrow and the bold title "Uses from your browser", the grey sentence, one rounded row "Web3 Score (read)" with its switch on, a rule, the small grey capitals "CHOSEN FOR THIS SITE" over the row "Tunnel: None (browser default)" with the link "Change", then a second rule and the small grey capitals "BRINGS ITS OWN" in the same style. Under that heading two rounded rows with no icon. 1 "Atlas price feed" with " · BTC_PRICE_0_1" and then " · runs only on this site" after it in grey and, at the right end, a bordered button "Add to browser". 2 "Atlas search" with " · search" in grey and the same button. The buttons are whole and on the same right edge, and nothing is cut at the popup edge, overlaps or scrolls sideways.',
          action: 'Visited a website on a mapped name whose manifest declares a price feed marked to run on the site alone and a search engine, allowed Web3 Score on the site, opened the key and pressed the Uses row.',
          ignore: [NAMED_ADDRESS]
        })
        await closeSiteInfo(app, popup)
      })
    } finally {
      await closeElectron(app)
      await served.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)

  it(`the Uses page says a record this version cannot read holds an integration the site would run for itself, and where to set it aside (${scheme})`, async () => {
    const served = await startAppServer()
    const site = underName(served)
    const seed = (dir: string): void => {
      mkdirSync(join(dir, 'integrations'), { recursive: true })
      writeFileSync(join(dir, 'integrations', 'grants.json'), `{"version":1,"grants":[{ "principal": "integration:${site.origin}#price", "origin": "${site.origin}", "declarationId": "price", "type": "teleport", "big": 12345678901234567890 }]}`)
    }
    const { app, chrome } = await launchShell({ scheme, args: [NAMED_HOST_RULES], seedProfile: seed })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of a site\'s own integration a kept record holds', async (check) => {
        await registerBareSite(app, site.origin, 'visual-brings-held', [
          { type: 'network-node', id: 'price', name: 'Atlas price feed', codes: ['BTC_PRICE_0_1'], entry: 'price.html', onTheFly: true },
          { type: 'search', id: 'find', name: 'Atlas search', url: 'https://search.example/?q=%s' }
        ] as Integration[])
        const view = await visit(app, chrome, `${site.origin}/`)
        const score = askUseTracked(site, view, ['WEB3_SCORE_0_1'])
        await waitQuestion(app)
        await answerQuestion(app, 'Allow on this site')
        await score.outcome
        const popup = await openSiteInfo(app, chrome)
        await popup.click('#uses-summary')
        await popup.waitForSelector('#brings-list')
        await popup.mouse.move(1, 1)
        const held = await popup.locator('#brings-list .brings-row').evaluateAll((rows) => rows.map((row) => `${row.querySelector('.brings-name')?.textContent ?? ''}|${row.querySelector('.brings-held')?.textContent ?? ''}`))
        check(`only the feed says a record holds it, and where to set it aside (${JSON.stringify(held)})`, held.length === 2 && held[0] === 'Atlas price feed|A record this version of Orivon cannot read holds this integration, so it does not run for this site. To let the site offer it again, set the record aside under Health in the Integrations page, which keeps a copy of it first.' && held[1] === 'Atlas search|')
        await state(check, app, `site-info-brings-held-onthefly-${scheme}`, {
          expected: 'The site info popup under the key button is open on its Uses page: the back arrow and the bold title "Uses from your browser", the grey sentence, one rounded row "Web3 Score (read)" with its switch on, a rule, the small grey capitals "CHOSEN FOR THIS SITE" over "Tunnel: None (browser default)" with the link "Change", then a second rule and the small grey capitals "BRINGS ITS OWN". Under that heading two rounded rows with no icon. 1 "Atlas price feed" with " · BTC_PRICE_0_1" and " · runs only on this site" in grey, and under those, in smaller grey type on about seven wrapped lines inside the left part of the row, "A record this version of Orivon cannot read holds this integration, so it does not run for this site. To let the site offer it again, set the record aside under Health in the Integrations page, which keeps a copy of it first."; at the right end the bordered button "Add to browser". 2 "Atlas search" with " · search" in grey, no small grey sentence under it, and the same button. The buttons are whole on the same right edge, the sentence does not run under a button, and nothing is cut at the popup edge, overlaps or scrolls sideways.',
          action: 'Started with a grants.json that holds a record this version cannot read for the site\'s price feed, visited the site on a mapped name whose manifest declares that feed marked to run on the site alone and a search engine, allowed Web3 Score on the site, opened the key and pressed the Uses row.',
          ignore: [NAMED_ADDRESS]
        })
        await closeSiteInfo(app, popup)
      })
    } finally {
      await closeElectron(app)
      await served.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}
