// Visual QA of orivon://settings/integrations on its Name resolution list when a domain is found for the person's own proxy: the group "Names ending
// .tunnelled" before "Every other name", holding the Orivon row with its line, its switch and Forget, in a wide window with the domain on and in a narrow
// one with it off, in light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { runPhase } from '../support/e2e-helpers.js'
import { foundDomainsSeamReady, seedFoundDomains } from '../support/found-domains-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { openIntegrations } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

let proxy: Socks5Fixture
beforeAll(async () => { proxy = await startSocks5Fixture({}) }, 60_000)
afterAll(async () => {
  await proxy?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const HEADING = 'Names ending .tunnelled'
const NARROW = { width: 700, height: 800 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, size?: { width: number, height: number }): Promise<void> {
  await prepareWindow(app, size)
  checkState(check, await captureState(app, name, spec))
}

/** Where a row of the page hides its words or loses its place: the line of the found domain is read whole, and a switch and Forget stay inside their row. */
async function hiddenOrOutside (body: Locator): Promise<string[]> {
  return await body.evaluate((root) => {
    const found: string[] = []
    for (const row of root.querySelectorAll<HTMLElement>('.irow')) {
      const box = row.getBoundingClientRect()
      for (const cell of row.querySelectorAll<HTMLElement>('.row-note, .row-found, .row-health > span:not(.dot), .row-uses, .row-uses-warn')) {
        if (getComputedStyle(cell).textOverflow === 'ellipsis' || cell.scrollWidth > cell.clientWidth) found.push(`cut: ${cell.textContent ?? ''}`)
      }
      const name = row.querySelector<HTMLElement>('.row-main')
      if (name !== null && name.getBoundingClientRect().width < 120) found.push(`name column collapsed: ${name.textContent ?? ''}`)
      for (const control of row.querySelectorAll<HTMLElement>('.row-control, .btn, .drag-grip')) {
        const at = control.getBoundingClientRect()
        if (at.left < box.left || at.right > box.right || at.top < box.top || at.bottom > box.bottom) found.push(`outside its row: ${control.className}`)
      }
    }
    return found
  })
}

for (const scheme of SCHEMES) {
  it(`Integrations > Name resolution lists a domain found for the proxy as a group with the Orivon row, its switch and Forget, wide with it on and narrow with it off (${scheme})`, async () => {
    const address = `127.0.0.1:${String(proxy.port)}`
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: async (userDataDir) => {
        writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': address } }))
        seedFoundDomains(userDataDir, [{ domain: '.tunnelled', carrier: { kind: 'socks5', address } }])
      }
    })
    try {
      await runPhase('visual state of a found domain in Name resolution', async (check) => {
        expect(await waitFor(async () => await foundDomainsSeamReady(app))).toBe(true)
        const page = await openIntegrations(app, chrome, '/type/name-resolution')
        const group = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: HEADING }) })
        await group.waitFor()
        check('the found domain is one row, the Orivon engine row, with its line, a switch that is on and Forget, and no grip', await group.locator('.irow').count() === 1 &&
          (await group.locator('.row-found').textContent()) === 'Through your proxy, found automatically' && await group.locator('.switch input').isChecked() &&
          await group.locator('button', { hasText: 'Forget' }).count() === 1 && await group.locator('.drag-grip').count() === 0)
        check('nothing is cut and no control leaves its row at 1280 px', (await hiddenOrOutside(page.locator('.integrations-body'))).length === 0, (await hiddenOrOutside(page.locator('.integrations-body'))).join(' | '))
        await group.evaluate((element) => { element.scrollIntoView({ block: 'center' }) })
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-found-domain-${scheme}`, {
          expected: 'orivon://settings/integrations/type/name-resolution at 1280 by 800, scrolled down to the groups, so that the way back, the title "Name resolution" with its count and glyph, the button "Add from a site..." and the grey paragraph are scrolled out of view above them, with Settings\' sidebar at the left (its one line "Integrations" highlighted with a small orange dot at its right end). The boxes follow one another under small grey headings in the order a name is tried: "Names ending .eth", then the box of each other namespace that a package of the browser serves, then "Names ending .tunnelled" and last "Every other name". "Names ending .eth": two rows with a grip and the numbers 1 and 2, the first the ENS package\'s mark (a white diamond on a blue tile), "Orivon\'s ENS resolver" over "ens.orivon.eth" and a red-brown (orange in the dark scheme) "Uses ETH_NET_0_1_READONLY: nothing answers it" line, the orange-dotted status "Needs setup: no Ethereum node", a switch that is on and the "more" button, of which the window shows the second, the tile O, "Orivon" over a small outlined pill "Built in engine", "Working", a switch that is on and the "more" button. "Names ending .tunnelled": one row with no grip and no number, an empty column where they stand so that its tile O is level with the tiles above and below it, "Orivon" over the pill "Built in engine" over the grey line "Through your proxy, found automatically", the green-dotted status "Working", a switch that is on and, in the place the "more" button has on the other rows, a small outlined button "Forget" in red-brown; no "more" button, no link on the name. "Every other name": one row, a grip and the number 1, the tile O, "Orivon" with its pill, "Working", a paler switch (locked) and the "more" button. The boxes share the same left and right edges, the tile columns line up, and nothing overlaps or is cut. Over each list of rows stands a slim framed box labelled "PATH" that reads what happens to a request, chips joined by arrows, and each row is a raised card with its grey "Web?" mark right after the name.',
          action: 'Opened orivon://settings/integrations/type/name-resolution on a profile whose own proxy has `.tunnelled` found for it, scrolled to the groups and moved the pointer out of the way.'
        })
        await group.locator('.switch').click()
        check('switched off, the row says its names open nowhere', await waitFor(async () => (await group.locator('.row-found').textContent()) === 'Off, so these names open nowhere. Found automatically through your proxy'))
        await prepareWindow(app, NARROW)
        check('nothing is cut and no control leaves its row at 700 px', await waitFor(async () => (await hiddenOrOutside(page.locator('.integrations-body'))).length === 0), (await hiddenOrOutside(page.locator('.integrations-body'))).join(' | '))
        await group.evaluate((element) => { element.scrollIntoView({ block: 'center' }) })
        await page.mouse.move(690, 20)
        await state(check, app, `integrations-found-domain-narrow-${scheme}`, {
          expected: 'orivon://settings/integrations/type/name-resolution at 700 by 800, scrolled down to the groups: the window, its tab strip and a toolbar whose address is cut short stay as they are, and Settings\' sidebar has scrolled out of view. The page is one column and its upper part, the title "Name resolution", its grey paragraph and the first boxes, is above the toolbar edge; the last two row cards of the box before ".tunnelled" stand at the top (a resolver of one of the browser\'s packages with its grip, number 1, mark, its address, the "Uses ..." line, a switch and the "more" button, its orange-dotted status "Needs setup: no Ethereum node" on a line of its own; Orivon with its grip, number 2, tile O, the pill "Built in engine", a switch, the "more" button and "Working" on a line of its own). "Names ending .tunnelled" sits over one row card drawn paler than the others, because it is off: an empty column where the grip stands, the tile O, "Orivon" over the pill "Built in engine" over the line "Off, so these names open nowhere. Found automatically through your proxy" on two lines, a switch that is off (grey knob at the left) and the outlined red-brown button "Forget", and the grey status "Off" with a grey dot on a line of its own. "Every other name" sits over one row card: a grip, the number 1, tile O, "Orivon" with its pill, a paler switch (locked), the "more" button and "Working" on a line of its own. The words are whole, the tile columns line up and nothing overlaps or is cut. Over each list of rows stands a slim framed box labelled "PATH" that reads what happens to a request, chips joined by arrows, and each row is a raised card with its grey "Web?" mark right after the name.',
          action: 'Switched the found domain off, made the window 700 by 800 and scrolled orivon://settings/integrations/type/name-resolution to the groups.'
        }, NARROW)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
