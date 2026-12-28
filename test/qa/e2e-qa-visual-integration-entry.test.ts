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

const NARROW = { width: 700, height: 800 }

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, size?: { width: number, height: number }): Promise<void> {
  await prepareWindow(app, size)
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
          conformance: { passed: 12, answered: 7, ran: 12, skipped: 3, failed: [], at: Date.UTC(2026, 9, 3) },
          version: '0.1.0'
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
        // The hero pushes the page down, so the first row of "Uses from your browser" would stand under the window's foot: the column is scrolled just far enough to bring that row's first line in whole, and not so far that the hero's foot leaves the pane.
        const scrolled = await page.locator('.content').evaluate((column) => {
          const line = document.querySelector('#section-uses .use-row .use-head')
          if (line === null) return null
          column.scrollBy(0, Math.max(0, Math.ceil(line.getBoundingClientRect().bottom - (window.innerHeight - 8))))
          return { lineBottom: line.getBoundingClientRect().bottom, windowBottom: window.innerHeight, heroBottom: document.querySelector('.pwe-hero')?.getBoundingClientRect().bottom ?? 0, columnTop: column.getBoundingClientRect().top }
        })
        check('the first line of the first row of "Uses from your browser" is whole inside the window and the foot of the hero is still in the pane', scrolled !== null && scrolled.lineBottom <= scrolled.windowBottom && scrolled.heroBottom > scrolled.columnTop, JSON.stringify(scrolled))
        await page.mouse.move(1230, 420)
        await state(check, app, `integrations-entry-${scheme}`, {
          expected: 'orivon://settings/integrations is open on the page of "Price desk"; the window, its tab strip and the address stay as they are. The Settings sidebar list reaches the window foot at its line "Integrations", highlighted with a small orange dot at its right end and with no line nested under it. The pane has no page heading and no button above the page; its column is scrolled so that only the foot of the hero shows at the top, a dark round-cornered panel with the lower part of its tile at the left and its last chip, "Part of the site.example package" with a chevron pointing right, and under it the cards stand in two columns. At the left, the wide column: "What it does" with one sentence; "What it provides" with a small tile glyph before each line, "Codes" and its code in a small boxed chip, in bold "Verified implementation \u00b7 12 tests passed at install", and "Integration not rated"; "What it may do", whose two rounded rows stand in a well coloured as the site-info popup is, each with a small outline glyph at the left (a network glyph, then a pulse line): "Connects to the network on its own" with a small grey "Required" chip at the right end of its row, and "Runs while the browser runs" with a switch at the right end that is on; then "Uses from your browser" with a dim intro line, "Switch off anything you do not want this integration to use. It can ask again.", and its first row, "Ethereum network (read)" with a small grey "Required" chip at the right end, whose first line is whole while the dim code line under it is cut by the window foot. At the right, the narrow column: "Health" with a green dot and "Working" in bold and, at the right end, a switch that is on; "Used by" with "No site uses it yet."; "Updates" with two lines, "Version 0.1.0 \u00b7 added 1 Jan 1970" and under it "Declaration" and eight hexadecimal characters; "Private windows" with an unchecked box and the words "Allow in private windows" in bold and a dim paragraph under it; and "Actions", whose heading is whole and whose button "Remove", an outline button across the card with red words, is cut by the window foot. Each card has a small heading in capital letters in the condensed face. Nothing overlaps or is cut at a side, the dim text is readable in this colour scheme, and no row is lit as if the pointer were on it.',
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
          expected: 'The same page with its content column scrolled to its end: the Settings sidebar stays whole at the left (the heading "Settings", the search box and the list, with the line Integrations lit and its orange dot at its foot) and there is one scrollbar at the right edge, the column\'s. In the wide column the card "What it may do" starts at the top of the pane with its two rows in their well; under it "Uses from your browser" carries its dim intro line and two rounded rows: "Ethereum network (read)" with a small grey "Required" chip at the right end and no switch, "ETH_NET_0_1_READONLY \u00b7 First node" in dim small type under it and the dim reason "Reads balances to price things" under that; and, dimmer, "Bitcoin network (read)" followed by a small grey "Optional" chip, "BTC_NET_0_1_READONLY \u00b7 mempool.space (Bitcoin)" and the reason "Reads bitcoin balances" under it, and at the right end a switch that is off (grey track, knob at the left). Under them a card "Chosen for this integration" holds one rounded row, "Ethereum network:" in dim type followed by "Browser default (First node)", with an underlined link "Change" at the right end, and the pane is empty under it. In the narrow column at the right, a sliver of the card above shows at the top edge, then "Private windows" with an unchecked box, the words "Allow in private windows" in bold and a dim paragraph ending "A private window that is already open is not changed.", and "Actions" with its heading and, whole, a small outline button "Remove" with red words across the card. Nothing overlaps or is cut at a side, the dim text is readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Scrolled the content column of the installed network node\'s page to its end.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the page of an installed integration in a narrow window draws its hero and its cards one under another (${scheme})`, async () => {
    const desk: Integration = { type: 'network-node', id: 'desk', name: 'Price desk', codes: [CODE], background: true, uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Reads balances to price things' }] }
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: (dir: string) => {
        seedInstalled(dir, [installedRow(desk, CODE)], [], ALL_BUILT_INS)
        seedGrant(dir, desk, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }], uses: [], conformance: { passed: 12, answered: 7, ran: 12, skipped: 3, failed: [], at: Date.UTC(2026, 9, 3) } })
      }
    })
    try {
      await runPhase('visual state of the page of an installed integration in a narrow window', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, entryPath(`${SITE}#desk`))
        await page.waitForSelector('#section-updates')
        await prepareWindow(app, NARROW)
        await page.waitForFunction(() => window.innerWidth <= 700)
        await page.locator('.content').evaluate((column) => { column.scrollTo(0, 0) })
        check('the narrow page does not scroll sideways', await page.evaluate(() => { const area = document.querySelector('.content'); return area !== null && area.scrollWidth <= area.clientWidth }))
        check('the cards stand one under another: the narrow column starts below the last card of the wide one', await page.evaluate(() => {
          const main = document.querySelector('.pwe-main')?.getBoundingClientRect()
          const side = document.querySelector('.pwe-side')?.getBoundingClientRect()
          return main !== undefined && side !== undefined && side.top >= main.bottom - 1 && Math.abs(side.left - main.left) <= 1
        }))
        await page.mouse.move(690, 420)
        await state(check, app, `integrations-entry-narrow-${scheme}`, {
          expected: 'orivon://settings/integrations is open on the page of "Price desk" at 700 by 800: the window, its tab strip and a toolbar whose address is cut short stay as they are. Settings\' sidebar is a strip along the top (the heading "Settings", its search box and a row of section lines cut at the right edge). Under a thin line, on one line, the small link "Integrations" with a chevron pointing left at the left and, at the right, a bordered button "All integrations of this kind" with a small network glyph; under them the hero, a dark round-cornered panel in the card colour of its package with a round-cornered tile with the letter P at the left of the name "Price desk" in large condensed capital letters and, right after the name, a small grey Web? mark on a plate. Under the name, in two rows, small outlined pills "From site.example" with the site underlined as a link, "Network node", "BTC_PRICE_0_1", "Verified implementation" with a small check and "Part of the site.example package" with a chevron pointing right. Under the hero the cards stand one under another across the pane: "What it does" with its sentence, then "What it provides" with its first line "Codes" and its code, cut by the window foot. Nothing overlaps or is cut at a side, the dim text is readable in this colour scheme, and no row is lit as if the pointer were on it.',
          action: 'Made the window 700 by 800 with the page of an installed network node open, and scrolled the pane to its top.'
        }, NARROW)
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
          expected: 'orivon://settings/integrations is open on the page of "Price desk", scrolled to its end. In the wide column, at the left, the last lines of "What it provides" ("Not checked", "Integration not rated") and the card "What it may do" with one row, "Connects to the network on its own" with a small grey "Required" chip. In the narrow column, at the right, the cards "Updates" and "Private windows" and then "Actions": under its heading a paragraph of grey text across the card, "A record this version of Orivon cannot read runs from the files of this site. Removing this integration leaves those files as they are, and adding it back is refused while the site serves other files. To free the files, set the record aside under Health in the Integrations page, which keeps a copy of it first.", and under it an outline button "Remove" with red words across the card, with room under the card before the window foot. The sentence wraps inside the card, is whole and does not touch the button; nothing overlaps or is cut.',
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
            lastRowVisible: last.bottom <= window.innerHeight + 1,
            sideways: column.scrollWidth > column.clientWidth + 1,
            nameUnderTile: (document.querySelector('.pwo-htext') as HTMLElement).getBoundingClientRect().top >= (document.querySelector('.pwo-htile') as HTMLElement).getBoundingClientRect().bottom - 1
          }
        })
        check(`at ${factor * 100}% the window is narrow and the frame is the one scroller, the strip with it`, read.narrow && read.frameScrolls && !read.columnScrolls && !read.documentScrolls, JSON.stringify(read))
        check(`at ${factor * 100}% the last section can be scrolled into view`, read.lastRowVisible, JSON.stringify(read))
        check(`at ${factor * 100}% nothing scrolls sideways and the name of the hero stands under its tile`, !read.sideways && read.nameUnderTile, JSON.stringify(read))
      }
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
