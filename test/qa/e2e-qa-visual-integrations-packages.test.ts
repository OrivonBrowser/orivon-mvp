// Visual QA of "All packages" and a package's "Info" page in orivon://settings/integrations: the grid of the shelf's cards under their title, count and type chips, the
// chip that keeps one type, and the Info page of a shipped package and of one a site offers (its hero, the two columns of About and what it may do beside the
// side card, its integrations by type), in a wide window, a very wide one and a narrow one, in light and in dark, audited, compared with a machine-local pixel
// baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { ALL_BUILT_INS, CODE, MINE, backLink, describeBuiltIns, installedRow, openIntegrations, seedGrant, seedInstalled } from '../support/integrations-page-support.js'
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

const WIDE = { width: 1280, height: 800 }
const VERY_WIDE = { width: 1700, height: 900 }
const NARROW = { width: 700, height: 800 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, size = WIDE): Promise<void> {
  await prepareWindow(app, size)
  checkState(check, await captureState(app, name, spec))
}

/** The page at the top, the pointer off every card: nothing is lifted as if it were on show. */
async function atTop (page: Page, x: number): Promise<void> {
  await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('.content')?.scrollTo(0, 0) })
  await page.mouse.move(x, 8)
}

const seeded = (dir: string): void => {
  seedInstalled(dir, [installedRow(MINE, CODE)])
  seedGrant(dir, MINE, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }, { id: 'background', risk: 6, optional: true, on: false }] })
}

for (const scheme of SCHEMES) {
  it(`orivon://settings/integrations/packages draws every package as cards in a grid under the type chips, whole and with one chip chosen, wide and narrow (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seeded })
    try {
      await runPhase('visual states of All packages', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/packages')
        await page.locator('.pwo-grid .pwo-cap').first().waitFor()
        check('the page draws its own title and no section heading over it', await page.locator('.pwo-title').textContent() === 'All packages' && await page.locator('.integrations-head').isHidden())
        check('the link back reads Integrations', await backLink(page).textContent() === 'Integrations')
        check('a chip is lit for All and the grid holds as many cards as the count says', await waitFor(async () => {
          const cards = await page.locator('.pwo-grid .pwo-cap').count()
          return await page.locator('.pwo-chip.on').count() === 1 && (await page.locator('.pwo-count').textContent()) === `${String(cards)} packages`
        }))
        check('the grid has more than one card on a row', await page.locator('.pwo-grid .pwo-cap').evaluateAll((cards) => new Set(cards.map((card) => Math.round(card.getBoundingClientRect().top))).size < cards.length))
        await atTop(page, 1270)
        await state(check, app, `integrations-packages-${scheme}`, {
          expected: 'orivon://settings/integrations/packages is open in a 1280 by 800 window; the window, its tab strip and the address "orivon://settings/integrations/packages" stay as they are, and Settings\' sidebar has its one line "Integrations" highlighted. The pane has no heading "Play with Ownership" and no button "Add from a site": a small accent-coloured link "Integrations" with a chevron pointing left is at the top, under it the title "ALL PACKAGES" in tall condensed capitals with a grey count "17 packages" at its right, then rows of rounded chips that wrap onto several lines: a filled blue chip "All 17" with its count, then outline chips each with a grey count ("Nodes 8", "Name resolution 2", "Loading 5", "Tunnel 2", "Catalogue 1", "Search 1", "Dashboard 2", "Protocols 4", and the other types). Under the chips a grid of the same capsule cards as the shelf, two to a row, in the build\'s list order: Nym (a teal field, a green "N" mark at the top right) and Uniswap (a dark red field, a magenta unicorn mark) in the first row, SQLite (a green field, a blue feather mark) and Orivon Components (an olive field, the round Orivon mark) in the second. Each card has a dark pill at its top left ("1 INTEGRATION", and "49 INTEGRATIONS" for Orivon Components), its name in white over a dark fade, pairs of a glyph and a mark, and in a light strip at its foot an outline "Info" button at the left and the grey words "Built in" at the right; the cards of the packages that update from a site, IPFS and Swarm among them, follow lower down, with a green "Open GUI" button and "From ipfs.orivon.eth" or "From swarm.orivon.eth" with a verified mark at the right. The second row of cards is cut by the window foot. No card is lifted as if the pointer were on it and nothing overlaps or is cut except by the window foot.',
          action: 'Opened orivon://settings/integrations/packages with an installed integration among the browser\'s packages and moved the pointer off the cards.'
        })
        await page.getByRole('button', { name: /^Name resolution/ }).click()
        check('the chip of the name resolvers is lit and the grid is shorter', await waitFor(async () => await page.getByRole('button', { name: /^Name resolution/ }).getAttribute('aria-pressed') === 'true' && await page.locator('.pwo-grid .pwo-cap').count() < 6))
        await atTop(page, 1270)
        await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur() })
        await state(check, app, `integrations-packages-chip-${scheme}`, {
          expected: 'The same page with the chip "Name resolution" chosen: it is the filled blue chip and "All" is an outline chip again, the count at the right of the title is smaller ("1 package" or a few), and the grid holds only the cards of the packages that hold a name resolver, the ENS card among them, with room left under the last card. The chips keep their wrapped rows and nothing overlaps or is cut.',
          action: 'Pressed the chip "Name resolution" of All packages and took the keyboard off it.'
        })
        await prepareWindow(app, NARROW)
        await page.getByRole('button', { name: /^All\s*\d+$/ }).click()
        await waitFor(async () => await page.getByRole('button', { name: /^All\s*\d+$/ }).getAttribute('aria-pressed') === 'true')
        await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur() })
        check('the narrow grid holds its cards in two columns of the pane and nothing reaches past the pane\'s edge', await page.evaluate(() => {
          const area = document.querySelector('.content')
          const cards = [...document.querySelectorAll('.pwo-grid .pwo-cap')]
          const edge = area?.getBoundingClientRect().right ?? 0
          return area !== null && area.scrollWidth <= area.clientWidth && new Set(cards.map((card) => Math.round(card.getBoundingClientRect().left))).size === 2 && cards.every((card) => card.getBoundingClientRect().right <= edge + 1)
        }))
        await atTop(page, 690)
        await state(check, app, `integrations-packages-narrow-${scheme}`, {
          expected: 'orivon://settings/integrations/packages at 700 by 800: the window, its tab strip and a toolbar whose address is cut short stay as they are. Settings\' sidebar is a strip along the top with the line "Integrations" in view. Under a thin line the page is one column: the link "Integrations" with a chevron pointing left, the title "ALL PACKAGES" with its grey count "17 packages" beside it, the chips wrapped onto several lines with "All 17" filled blue, and the cards two to a row, each as wide as a shelf card (Nym teal at the left and Uniswap dark red at the right, each with an outline "Info" button and the grey words "Built in" in its foot strip), the page cut by the window foot. No card is lifted as if the pointer were on it, nothing scrolls sideways and nothing overlaps.',
          action: 'Made the window 700 by 800 with All packages open and its chip All chosen.'
        }, NARROW)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations/package/orivon.ipfs draws the Info page of a shipped package: hero, about, what it may do, integrations by type, wide, very wide and narrow (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seeded })
    try {
      await runPhase('visual states of the Info page of a shipped package', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/package/orivon.ipfs')
        await page.locator('.pwo-grp').first().waitFor()
        check('the page draws its own hero and no section heading over it', await page.locator('.pwo-htitle').textContent() === 'IPFS' && await page.locator('.integrations-head').isHidden())
        check('it names the site it updates from, links to the GUI and holds no switch', (await page.locator('.pwo-origin').textContent() ?? '').includes('ipfs.orivon.eth') && await page.getByRole('link', { name: 'Open GUI' }).count() === 1 && await page.locator('.pwo-pkg .switch').count() === 0)
        await atTop(page, 1270)
        await state(check, app, `integrations-package-info-${scheme}`, {
          expected: 'orivon://settings/integrations/package/orivon.ipfs is open in a 1280 by 800 window; the address reads so. In the pane a small accent-coloured link "Integrations" with a chevron pointing left is at the top, with no heading "Play with Ownership" over the page. Under it a wide rounded hero with a deep rose field and a dark fade at its foot: at its left a rounded dark tile holding the IPFS cube mark, beside it the small caps "PACKAGE", the title "IPFS" in large condensed capitals, a mono chip "orivon.ipfs" and "From ipfs.orivon.eth" (the site, underlined) with its verified mark, and at the right a green "Open GUI" button with a play triangle; a large faint cube mark fills the right of the field. Under the hero, at the left, a card headed "ABOUT THIS PACKAGE" with the package\'s summary in bold and, under it, a card headed "WHAT IT MAY DO" saying the list is read-only here and that the package holds no grants; at the right a card with the stats "6 integrations", "Installed" over "ipfs.orivon.eth" and "Verified name", and a list of details (Package name "orivon.ipfs", Source "https://ipfs.orivon.eth", Codes in grey chips, Record types, "Link to it" with "orvint://GUI/orivon.ipfs" in mono). Nothing overlaps and nothing is cut except by the window foot.',
          action: 'Opened orivon://settings/integrations/package/orivon.ipfs and moved the pointer off the page.'
        })
        await page.evaluate(() => { document.querySelector('.content')?.scrollTo(0, document.querySelector('.content')?.scrollHeight ?? 0) })
        await page.mouse.move(1270, 8)
        await state(check, app, `integrations-package-info-members-${scheme}`, {
          expected: 'The same Info page scrolled to its foot. A card headed "INTEGRATIONS IN THIS PACKAGE" holds groups, one for each kind of integration the package holds, each in its own framed block: a head with the kind\'s glyph in a small square, the kind\'s name in condensed capitals ("NODES", "LOADING", "PROTOCOLS") with a round count badge (3, 2 and 1) and, at the right, an accent link "Open <kind>" with a chevron ("Open Nodes", "Open Loading", "Open Protocols"); under each head the rows of its integrations, each with the IPFS cube mark in a small white square, the integration\'s name in bold (Orivon\'s IPFS node, IPFS gateways, for a site on a tunnel and Pinning service under Nodes; Orivon\'s IPFS node and Public gateways under Loading; IPFS under Protocols) followed by a small grey pill "Web?" with a dot, a grey line under it (its codes in mono) and a chevron at the right of every row, the protocols row included. No row is lit as if the pointer were on it and nothing overlaps or is cut.',
          action: 'Scrolled the Info page of IPFS to its foot and moved the pointer off the rows.'
        })
        await prepareWindow(app, VERY_WIDE)
        await atTop(page, 1690)
        await state(check, app, `integrations-package-info-wide-${scheme}`, {
          expected: 'The same Info page at 1700 by 900, where the column is wide enough for two columns: the cards "ABOUT THIS PACKAGE" and "WHAT IT MAY DO" stand side by side, level at their tops, under the hero, with the side card of stats and details at the far right and the card of integrations by type under the two. The hero is as wide as the left columns together. No card is cut off or overlaps another.',
          action: 'Made the window 1700 by 900 and scrolled the Info page of IPFS to its top.'
        }, VERY_WIDE)
        await prepareWindow(app, NARROW)
        await atTop(page, 690)
        check('the narrow page does not scroll sideways', await page.evaluate(() => { const area = document.querySelector('.content'); return area !== null && area.scrollWidth <= area.clientWidth }))
        await state(check, app, `integrations-package-info-narrow-${scheme}`, {
          expected: 'orivon://settings/integrations/package/orivon.ipfs at 700 by 800: the window, its tab strip and a toolbar whose address is cut short stay as they are. Settings\' sidebar is a strip along the top. Under a thin line the page is one column: the link "Integrations" with a chevron pointing left, the hero (the cube mark tile, "PACKAGE", the title "IPFS", the mono chip "orivon.ipfs", "From ipfs.orivon.eth" (the site, underlined) with its verified mark and the green "Open GUI" button at its right end) and under it the card "ABOUT THIS PACKAGE", the page cut by the window foot. Nothing scrolls sideways, nothing overlaps and no text is cut.',
          action: 'Made the window 700 by 800 with the Info page of IPFS open, at its top.'
        }, NARROW)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`orivon://settings/integrations/package/<name> draws the Info page of a package a site offers: its origin and verified name, its grants read-only and its one integration (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seeded })
    try {
      await runPhase('visual states of the Info page of an installed package', async (check) => {
        await describeBuiltIns(app, ALL_BUILT_INS)
        const page = await openIntegrations(app, chrome, '/packages')
        // Every package the build carries reads verified as well, so the card is the one the installed site offers, named by its host.
        const offered = page.locator('.pwo-cap[data-package="example.site"]').filter({ has: page.locator('.pwo-verified') })
        await offered.waitFor()
        const name = await offered.getAttribute('data-package')
        check(`the package a site offers is among the cards, named by the site (${name ?? ''})`, name === 'example.site')
        await offered.getByRole('link', { name: /^Info about/ }).click()
        await page.locator('.pwo-pkg .pwo-hero').waitFor()
        check('the origin says where it comes from and carries the verified mark', await waitFor(async () => (await page.locator('.pwo-origin').textContent())?.startsWith('From site.example') === true && await page.locator('.pwo-origin .pwo-verified').count() === 1))
        const grants = page.locator('.pwo-card', { has: page.locator('.pwo-sh', { hasText: 'What it may do' }) })
        await grants.locator('.grant-state').first().waitFor()
        check('its grants are shown by state, with no switch', await grants.locator('.grant-state').count() >= 1 && await grants.locator('.switch').count() === 0)
        check('its one integration is a row linking to its own page', await page.locator('a.pwo-irow.linked').count() === 1)
        check('the link back goes to All packages', await backLink(page).textContent() === 'All packages')
        await atTop(page, 1270)
        await state(check, app, `integrations-package-info-installed-${scheme}`, {
          expected: 'The Info page of the package that the site "site.example" offers, in a 1280 by 800 window, reached from All packages (the link at the top reads "All packages"). The hero has a coloured field with a letter tile or the site\'s picture, the package\'s title in large condensed capitals, its reverse-DNS name in a mono chip and, beside it, "From site.example" with a check mark that means the name is verified. There is no "Open GUI" button. Under the hero the card "ABOUT THIS PACKAGE" and the card "WHAT IT MAY DO", which lists the grants as the site-info popup does (a round glyph, its words and, at the right end, a small state word such as "Required" or "Off" in place of a switch), then the card "INTEGRATIONS IN THIS PACKAGE" with one group, "NETWORK NODES", holding one row, "My feed", with a chevron; the side card at the right gives "1 integration", the origin and its details. Nothing overlaps and nothing is cut except by the window foot.',
          action: 'Opened All packages with an installed integration and a grant, and pressed Info on the card of the package that integration belongs to.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
