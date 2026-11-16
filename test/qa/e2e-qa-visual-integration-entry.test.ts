// Visual QA of the page of one installed integration at orivon://settings/integrations/entry/<id>: who offered it, its install tests
// and badge, its health, the grants it asks for, what it uses and who answers each, the sites that use it, its update and
// the private windows switch, in light and in dark, audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The page is described through the e2e build's
// own hook for built-ins, and the installed integration is seeded with its record and its grants.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, CODE, SITE, builtIn, describeBuiltIns, entryPath, installedRow, openIntegrations, seedGrant, seedInstalled } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the page of an installed integration draws who offered it, its tests, grants, what it uses and the private windows switch (${scheme})`, async () => {
    const desk: Integration = {
      type: 'network-node',
      id: 'desk',
      name: 'Price desk',
      codes: [CODE],
      background: true,
      uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Reads balances to price things' }, { code: 'BTC_NET_0_1_READONLY', optional: true, why: 'Reads bitcoin balances' }]
    }
    const spare = { ...builtIn('Spare node', 'network-node', 'ETH_NET_0_1_READONLY'), provides: ['ETH_NET_0_1_READONLY' as const] }
    const first = { ...builtIn('First node', 'network-node', 'ETH_NET_0_1_READONLY'), provides: ['ETH_NET_0_1_READONLY' as const] }
    const builtIns = [...ALL_BUILT_INS, first, spare]
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: (dir: string) => {
        seedInstalled(dir, [installedRow(desk, CODE)], [], builtIns)
        seedGrant(dir, desk, {
          grants: [{ id: 'network-node', risk: 5, optional: false, on: true }, { id: 'background', risk: 6, optional: true, on: true }],
          uses: [{ code: 'ETH_NET_0_1_READONLY', groups: ['read'] }],
          conformance: { passed: 12, answered: 7, ran: 12, skipped: 3, failed: [], at: Date.UTC(2026, 9, 3) }
        })
      }
    })
    try {
      await runPhase('visual state of the page of an installed integration', async (check) => {
        await describeBuiltIns(app, builtIns)
        const page = await openIntegrations(app, chrome, entryPath(`${SITE}#desk`))
        await page.waitForSelector('#section-updates')
        check('the sections are drawn', await page.locator('.entry-section').count() >= 7, String(await page.locator('.entry-section').count()))
        check('the integration is verified', await page.locator('.verified-chip').count() === 1)
        check('its health is Working', await page.locator('.health-words').textContent() === 'Working', String(await page.locator('.health-words').textContent()))
        // The back link pushes the page down, so the first row of "Uses from your browser" would stand under the window's foot: the column is scrolled just far enough to bring that row's first line in whole, and not so far that the page heading leaves the pane.
        const scrolled = await page.locator('.content').evaluate((column) => {
          const line = document.querySelector('#section-uses .use-row .use-head')
          if (line === null) return null
          column.scrollBy(0, Math.max(0, Math.ceil(line.getBoundingClientRect().bottom - (window.innerHeight - 8))))
          return { lineBottom: line.getBoundingClientRect().bottom, windowBottom: window.innerHeight, headTop: document.querySelector('.integrations-head h2')?.getBoundingClientRect().top ?? 0, columnTop: column.getBoundingClientRect().top }
        })
        check('the first line of the first row of "Uses from your browser" is whole inside the window and the page heading is still in the pane', scrolled !== null && scrolled.lineBottom <= scrolled.windowBottom && scrolled.headTop >= scrolled.columnTop, JSON.stringify(scrolled))
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-entry-${scheme}`, {
          expected: 'orivon://settings/integrations is open on the page of "Price desk"; the window, its tab strip and the address stay as they are. The Settings sidebar list reaches the window foot at its line "Integrations", highlighted with a small orange dot at its right end and with no line nested under it (the lines that follow it in the list are below the window). In the pane, under the page heading "Integrations" with its grey line and the button "Add from a site..." at the right, a small link "Integrations" with a chevron pointing left before it, and under it a link "All integrations of this kind", then a large round-cornered coloured tile with the letter P at the left of the name "Price desk" in large type and, right after the name, a small grey "Web?" mark (a grey dot before the word), under it the small grey words "From site.example" with the site as a link, and under that a row of small chips: grey "Network node", grey "BTC_PRICE_0_1" and a green "Verified implementation". Below, one block under another, each with a small grey heading: "What it does" with one sentence; "What it provides" with the label "Codes" and its code, then in green bold "Verified implementation \u00b7 12 tests passed at install" and in grey "Integration not rated"; "Health" with a green dot and "Working" and, at the right, a switch that is on; "What it may do" lists two rounded rows, each with a small outline glyph at the left (a network glyph, then a pulse line): "Connects to the network on its own" with a small grey "Required" chip at the right end of its row, and "Runs while the browser runs" with a switch at the right end that is on. The column is scrolled a little, so the page heading stays whole at the top of the pane, and the page is cut at the bottom of the window inside the next block, "Uses from your browser": a dim intro line reads "Switch off anything you do not want this integration to use. It can ask again.", and the first row, "Ethereum network (read)" with a small grey "Required" chip at the right end, shows its first line whole while the dim code line under it is cut by the window. Nothing overlaps or is cut at a side, the dim text is readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Described a built-in node for the Ethereum code, started with an installed network node that has a verified install record, two grants and two uses, and opened its page.'
        })
        await page.locator('.content').evaluate((column) => { column.scrollTo(0, column.scrollHeight) })
        check('the content column scrolled and the document did not', await page.evaluate(() => (document.scrollingElement?.scrollTop ?? 0) === 0 && (document.querySelector('.content')?.scrollTop ?? 0) > 0))
        const groups = await page.locator('#section-uses .use-row').evaluateAll((items) => items.map((item) => {
          const toggle = item.querySelector('.switch')
          return { words: item.querySelector('.use-words')?.textContent, what: item.getAttribute('title'), risk: item.querySelector('.risk-chip')?.textContent ?? null, control: toggle === null ? item.querySelector('.grant-state')?.textContent : toggle.getAttribute('aria-checked') === 'true' ? 'on' : 'off' }
        }))
        check('each group of each code is a row as the site-info popup draws a site\'s: the Ethereum group is labelled Required with no switch and the Bitcoin group is a switch that is off, and a low group wears no risk chip', JSON.stringify(groups) === JSON.stringify([
          { words: 'Ethereum network (read)', what: 'Read the Ethereum blockchain: balances, transactions and contract data', risk: null, control: 'Required' },
          { words: 'Bitcoin network (read)', what: 'Read your Bitcoin balances and history', risk: null, control: 'off' }
        ]), JSON.stringify(groups))
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-entry-lower-${scheme}`, {
          expected: 'The same page with its content column scrolled to its end: the Settings sidebar stays whole at the left (the heading "Settings", the search box and the list, with the line Integrations lit and its orange dot at its foot) and there is one scrollbar at the right edge, the column\'s. The first line at the top of the pane is the row "Runs while the browser runs" with its switch on, the Health row and the first row of "What it may do" scrolled out above (a sliver of that row\'s box shows at the top edge). "Uses from your browser" carries its dim intro line and two rounded rows: "Ethereum network (read)" with a small grey "Required" chip at the right end and no switch, "ETH_NET_0_1_READONLY \u00b7 First node" in dim small type under it and the dim reason "Reads balances to price things" under that; and, dimmer, "Bitcoin network (read)" followed by a small grey "Optional" chip, "BTC_NET_0_1_READONLY \u00b7 mempool.space (Bitcoin)" and the reason "Reads bitcoin balances" under it, and at the right end a switch that is off (grey track, knob at the left). Under them a heading "Chosen for this integration" holds one rounded row, "Ethereum network:" in dim type followed by "Browser default (First node)", with a link "Change" at the right end. Then "Used by" with the dim words "No site uses it yet."; "Updates" with "Version", eight hexadecimal characters, "\u00b7 added 1 Jan 1970"; "Private windows" with an unchecked box and the words "Allow in private windows" in bold, and under it two dim sentences ending "A private window that is already open is not changed."; and at the foot a small button "Remove" with a red outline and red words. Nothing overlaps or is cut at a side, the dim text is readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Scrolled the content column of the installed network node\'s page to its end.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Actions section warns before Remove while a record this version cannot read holds the files of the site (${scheme})`, async () => {
    const desk: Integration = { type: 'network-node', id: 'desk', name: 'Price desk', codes: [CODE], entry: 'desk.html' }
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: (dir: string) => {
        seedInstalled(dir, [installedRow(desk, CODE)])
        seedGrant(dir, desk, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }] })
        const path = join(dir, 'integrations', 'grants.json')
        const file = JSON.parse(readFileSync(path, 'utf8')) as { grants: unknown[] }
        file.grants.push({ principal: `integration:${SITE}#future`, origin: SITE, declarationId: 'future', type: 'teleport', bundleHash: 'sha256:feed' })
        writeFileSync(path, JSON.stringify(file))
      }
    })
    try {
      await runPhase('visual state of the Actions section with a kept record', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, entryPath(`${SITE}#desk`))
        await page.waitForSelector('#section-actions')
        check('the warning stands above the Remove button', await page.locator('#section-actions .entry-remove-warning').count() === 1 && await page.locator('#section-actions .btn.danger').textContent() === 'Remove')
        await page.locator('.content').evaluate((column) => { column.scrollTo(0, column.scrollHeight) })
        check('the Remove button has room under it', await page.locator('#section-actions .btn.danger').evaluate((button) => window.innerHeight - button.getBoundingClientRect().bottom >= 8))
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-entry-kept-remove-${scheme}`, {
          expected: 'orivon://settings/integrations is open on the page of "Price desk", scrolled to its end. The last section, which has no heading of its own, holds a paragraph of grey text across its width, "A record this version of Orivon cannot read runs from the files of this site. Removing this integration leaves those files as they are, and adding it back is refused while the site serves other files. To free the files, set the record aside under Health in the Integrations page, which keeps a copy of it first.", and under it the small red-outlined button "Remove", with room under the button before the window foot. The sentence wraps inside the pane, is whole and does not touch the button; nothing overlaps or is cut.',
          action: 'Started with an installed network node and a grants.json that also holds a record this version cannot read, naming the same site and a bundle, opened the node\'s page and scrolled to its end.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}

it('a narrow window zoomed to 300% and to 400% scrolls the page as one, strip included, and reaches the last row', async () => {
  const desk: Integration = { type: 'network-node', id: 'desk', name: 'Price desk', codes: [CODE], background: true, uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Reads balances to price things' }] }
  const { app, chrome } = await launchShell({
    scheme: 'light',
    seedProfile: (dir: string) => {
      seedInstalled(dir, [installedRow(desk, CODE)], [], ALL_BUILT_INS)
      seedGrant(dir, desk, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }], uses: [], conformance: { passed: 1, answered: 1, ran: 1, skipped: 0, failed: [], at: Date.UTC(2026, 9, 3) } })
    }
  })
  try {
    await runPhase('zoomed narrow window of the page of an installed integration', async (check) => {
      await describeBuiltIns(app, ALL_BUILT_INS)
      const page = await openIntegrations(app, chrome, entryPath(`${SITE}#desk`))
      await page.waitForSelector('#section-actions')
      for (const factor of [3, 4]) {
        await app.evaluate(({ webContents }, zoom) => {
          for (const contents of webContents.getAllWebContents()) if (contents.getURL().startsWith('orivon://settings')) contents.setZoomFactor(zoom)
        }, factor)
        await page.waitForFunction(() => window.innerWidth <= 760)
        const read = await page.evaluate(async () => {
          const frame = document.querySelector('.layout') as HTMLElement
          const column = document.querySelector('.content') as HTMLElement
          frame.scrollTop = frame.scrollHeight
          await new Promise((resolve) => requestAnimationFrame(resolve))
          const last = (document.querySelector('#section-actions') as HTMLElement).getBoundingClientRect()
          return {
            narrow: window.innerWidth <= 760,
            frameScrolls: frame.scrollHeight > frame.clientHeight,
            columnScrolls: column.scrollHeight > column.clientHeight + 1,
            documentScrolls: (document.scrollingElement?.scrollHeight ?? 0) > window.innerHeight,
            lastRowVisible: last.bottom <= window.innerHeight + 1
          }
        })
        check(`at ${factor * 100}% the window is narrow and the frame is the one scroller, the strip with it`, read.narrow && read.frameScrolls && !read.columnScrolls && !read.documentScrolls, JSON.stringify(read))
        check(`at ${factor * 100}% the last section can be scrolled into view`, read.lastRowVisible, JSON.stringify(read))
      }
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
