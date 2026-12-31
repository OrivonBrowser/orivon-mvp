// Visual QA of where a person chooses a tunnel, in the same way as e2e-qa-visual: each state is reached through the real UI, audited,
// compared with a machine-local baseline and written to qa-artifacts/latest/states/ for reading (npm run qa:report lists them).
// The states: the tunnel list the tunnel button opens on a website, with "Always use for this site" off and on; the question asked
// before a tunnel is set browser-wide while ten tabs keep their own, whose list must scroll inside the notice with the buttons in view;
// and, with an installed tunnel integration, Settings > Tunnels, whose default tunnel lists it as a third choice named with the site
// it came from and asks first what Orivon's own requests then depend on, and the popup, whose tab panel lists it beside Nym and the
// proxy and whose Browser-wide panel asks the same question. The name is the longest a declaration may carry.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { closeSiteInfo, NAMED_HOST_RULES, startAppServer, underName } from '../integrations/use-support.js'
import { activateTunnel, LONG_TUNNEL_NAME, openTunnelPopup, seedInstalledTunnel, TUNNEL_FROM } from '../integrations/third-party-tunnel-support.js'
import { standInTunnel } from '../support/stand-in-tunnel.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import { captureState, checkState, popupSized, prepareWindow, SCHEMES, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { openSettings } from '../support/web3sites-kept-support.js'

/** The address text of a fixture page in the toolbar: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
/** The address text of a page on a mapped name: its port changes on every run. */
const NAMED_ADDRESS: Rect = { x: 240, y: 44, width: 300, height: 24 }
/** The line under the popup's title that names the page's origin, port included. */
const POPUP_ORIGIN: Rect = { x: 900, y: 106, width: 200, height: 20 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** What the popup's page holds against the room it was given: it scrolls when the content is taller than the cap. */
async function roomOf (list: Page): Promise<{ content: number, room: number }> {
  return await list.evaluate(() => {
    const page = document.querySelector('.page') as HTMLElement
    return { content: page.scrollHeight, room: page.clientHeight }
  })
}

/** The website's address under the heading of the list, in window coordinates: its port changes on every run, so a baseline skips it. */
async function claimRect (app: ElectronApplication, list: Page): Promise<Rect> {
  const box = await list.locator('.site-claim').boundingBox() as Rect
  const view = await app.evaluate(({ BaseWindow }) => {
    const [win] = BaseWindow.getAllWindows()
    const views = (win?.contentView.children ?? []) as unknown as Array<{ getBounds: () => { x: number, y: number }, webContents?: { getURL: () => string } }>
    return views.find((v) => (v.webContents?.getURL() ?? '').includes('/site-info/'))?.getBounds() ?? { x: 0, y: 0 }
  })
  return { x: view.x + box.x, y: view.y + box.y, width: box.width, height: box.height }
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

for (const scheme of SCHEMES) {
  it(`the tunnel list of a website shows "Always use for this site" off and on, and the question about tabs that keep their own tunnel scrolls its list (${scheme})`, async () => {
    const titled = await startServer((req, res) => { html(res, `<!doctype html><meta charset="utf-8"><title>Tab ${req.url ?? ''}: a page whose title is long enough to need an ellipsis in the list</title><body>page`) })
    const site = `http://site.qa.test:${new URL(titled.origin).port}/`
    const dir = mkdtempSync(join(tmpdir(), 'orivon-qa-tunnels-'))
    writeFileSync(join(dir, 'fake.json'), JSON.stringify({ failStart: false, log: join(dir, 'fake.log'), targets: {} }))
    writeFileSync(join(dir, 'fake.log'), '')
    const { app, chrome } = await launchShell({
      scheme,
      env: { ...(await standInTunnel(join(dir, 'fake.json'))).env },
      args: ['--host-resolver-rules=MAP site.qa.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
      seedProfile: (userDataDir: string) => { writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.tunnel.everywhere': true } })) }
    })
    const listOf = async (): Promise<Page> => {
      expect(await waitFor(async () => await chrome.locator('#tunnel-btn').isVisible())).toBe(true)
      if (!await popoverShown(app, '/site-info/')) await chrome.click('#tunnel-btn')
      expect(await waitFor(async () => await popoverShown(app, '/site-info/'))).toBe(true)
      return app.windows().find((w) => w.url().includes('/site-info/')) as Page
    }
    const closeList = async (): Promise<void> => {
      await chrome.click('#tunnel-btn')
      expect(await waitFor(async () => !(await popoverShown(app, '/site-info/')))).toBe(true)
    }
    // A tab that follows the browser's tunnel keeps a direct choice of its own once its lit row is turned off on the first panel.
    const keepDirect = async (): Promise<void> => {
      const list = await listOf()
      await list.click('#tunnel-tab-first')
      await list.click('#tunnel-switch-nym')
      await list.waitForSelector('#tunnel-switch-nym[aria-checked="false"]')
      await closeList()
    }
    try {
      await runPhase('visual states of the tunnel list on a website and of the question about tabs', async (check) => {
        // The window is sized before a list is open: a resize closes it.
        await prepareWindow(app)
        await keepDirect()
        await visit(app, chrome, site)
        const list = await listOf()
        await list.waitForSelector('#tunnel-switch-always:not([disabled])')
        expect(await popupSized(app, '/site-info/')).toBe(true)
        check('the list is the tab\'s, names the website, and "Always use for this site" is off', await list.locator('#tunnel-tab-first').textContent() === 'This tab' && (await list.locator('.site-claim').textContent())?.includes('site.qa.test') === true && await list.locator('#tunnel-switch-always').getAttribute('aria-checked') === 'false')
        const claim = await claimRect(app, list)
        // The proxy row has its address field open (no address is saved), the tallest ordinary state of this panel.
        const off = await roomOf(list)
        check('the first panel with the proxy\'s address field open fits the popup, with no scrollbar', off.content <= off.room, JSON.stringify(off))
        await state(check, app, `tunnel-list-website-always-off-${scheme}`, {
          expected: 'The popup under the tunnel button on a website, headed "Tunnels" with the website\'s address under the heading, a two-part control "This tab" (selected) and "Browser-wide", two tunnels "Nym" (the stand-in, with "from nym.orivon.eth" under its name, and no "Open GUI" because it has no page) and then "Your proxy", with switches that are off, a row "Always use for this site" with a switch that is off and the line "Keeps this choice after the tab closes.", and one sentence under it: "Sites in this tab go direct. A site saved to a tunnel keeps it.". There is no scrollbar. Nothing is cut off and the popup sits inside the window.',
          action: 'Sent a new tab direct under a tunnelled browser, opened a website in it and pressed the tunnel button.',
          ignore: [FIXTURE_ADDRESS, claim]
        })
        await list.click('#tunnel-switch-always')
        await list.waitForSelector('#tunnel-switch-always[aria-checked="true"]')
        expect(await popupSized(app, '/site-info/')).toBe(true)
        const on = await roomOf(list)
        check('the same panel with "Always use for this site" on and its line fits the popup, with no scrollbar', on.content <= on.room, JSON.stringify(on))
        await state(check, app, `tunnel-list-website-always-on-${scheme}`, {
          expected: 'The same popup with the "Always use for this site" switch on and the line "Saved for this site, in every tab."; everything else as before, the two tunnels still off, and still one sentence under it and no scrollbar.',
          action: 'Pressed "Always use for this site".',
          ignore: [FIXTURE_ADDRESS, claim]
        })
        await closeList()

        // Nine more tabs keep their own direct choice, so the question that follows has more rows than its list shows at once.
        for (let n = 1; n <= 9; n++) {
          await chrome.click('#new-tab')
          await keepDirect()
          await visit(app, chrome, `${titled.origin}/${String(n)}`)
        }
        await chrome.click('#new-tab')
        const browserWide = await listOf()
        await browserWide.click('#tunnel-switch-nym')
        await browserWide.waitForSelector('#tunnel-switch-nym[aria-checked="false"]')
        await browserWide.click('#tunnel-switch-nym')
        await browserWide.waitForSelector('#tunnel-prompt-cancel')
        expect(await popupSized(app, '/site-info/')).toBe(true)
        const seen = await browserWide.evaluate(() => {
          const kept = document.querySelector('.tunnel-kept') as HTMLElement
          const text = (document.querySelector('.tunnel-notice-text') as HTMLElement).getBoundingClientRect()
          const proceed = (document.querySelector('#tunnel-prompt-proceed') as HTMLElement).getBoundingClientRect()
          return { rows: kept.children.length, scrolls: kept.scrollHeight > kept.clientHeight, textTop: text.top, proceedBottom: proceed.bottom, height: window.innerHeight }
        })
        check('ten tabs are listed, the list scrolls inside the notice, and the question and its buttons stay in view', seen.rows === 10 && seen.scrolls && seen.textTop >= 0 && seen.proceedBottom <= seen.height, JSON.stringify(seen))
        await state(check, app, `browser-wide-prompt-${scheme}`, {
          expected: 'The popup\'s Browser-wide panel with a question in a tinted box: "You are setting this tunnel browser-wide, but some tabs will keep using their tab-specific tunnel." over a list of tabs, each a page title cut with an ellipsis at the left and "Direct" at the right; the list shows about five rows and scrolls inside the box, and under it the buttons "Cancel" and "Proceed" are fully visible. The box and the popup sit inside the window and nothing is cut off.',
          action: 'Kept ten tabs direct under a tunnelled browser, turned the browser-wide tunnel off and on again from a tab that follows it.'
        })
        await browserWide.click('#tunnel-prompt-cancel')
      })
    } finally {
      await closeElectron(app)
      await titled.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 4 * QA_TEST_TIMEOUT_MS)

  it(`Settings > Tunnels names the installed tunnel with the site it came from, and asks first what Orivon's own requests then depend on (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seedInstalledTunnel(true) })
    try {
      await runPhase('visual states of the default tunnel with an installed tunnel', async (check) => {
        await activateTunnel(app)
        const settings = await openSettings(app, chrome, 'tunnels')
        await settings.waitForSelector('#row-route-kind select')
        const label = `${LONG_TUNNEL_NAME} · from ${TUNNEL_FROM}`
        const choices = await settings.locator('#row-route-kind option').allTextContents()
        check('the choice lists the person\'s proxy, the Nym tunnel and the installed tunnel named with its site', choices.length === 3 && choices.includes('Your own SOCKS5 address') && choices.includes(label) && choices.some((choice) => choice.startsWith('Nym')), choices.join('|'))
        check('the saved choice shows it selected', await settings.locator('#row-route-kind select').inputValue() === 'integration')
        check('its row does not run past the page', await settings.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
        await prepareWindow(app)
        await settings.mouse.move(1180, 300)
        checkState(check, await captureState(app, `settings-tunnels-integration-${scheme}`, {
          expected: 'orivon://settings is open on Tunnels. The first row, "Default tunnel", has a small "Changed" chip after its name, its help text on the left and, at its right, a drop-down that shows the installed tunnel selected, with a "Reset" link beside it: its long name, "Mixer relay that gives every tab a circuit of its own, wider", then a middle dot and "from https://tunnels.long-named-site.example" (the drop-down is narrower than the text, so the text is cut at its right edge or wraps inside the control, and nothing spills over the help text). There is no notice box under the help text of that row. The row below it, "Send all of Orivon\'s traffic through the default tunnel", is drawn as usual with its switch off and, under its own help text, a plain paragraph that starts "While all of Orivon\'s traffic goes through the default tunnel, Orivon\'s own requests depend on Mixer relay that gives every tab a circuit of its own, wider"; nothing overlaps or is cut.',
          action: 'Started with a profile that had a tunnel installed from a site and the default tunnel already set to it, made it the active one, and opened Settings > Tunnels.'
        }))
        await settings.selectOption('#row-route-kind select', 'nym')
        await settings.selectOption('#row-route-kind select', 'integration')
        await settings.waitForSelector('#row-route-kind .route-confirm')
        await settings.mouse.move(1180, 300)
        checkState(check, await captureState(app, `settings-tunnels-integration-ask-${scheme}`, {
          expected: 'orivon://settings on Tunnels, the "Default tunnel" row now showing the Nym tunnel in its drop-down because nothing was saved yet. Under the help text sits a tinted rounded box holding a paragraph in dim type that starts "While all of Orivon\'s traffic goes through the default tunnel, Orivon\'s own requests depend on Mixer relay that gives every tab a circuit of its own, wider" and goes on to say that the list that can switch integrations off goes through it and that there is no other tunnel and no direct connection to fall back to. Under the paragraph two buttons: Cancel and "Use Mixer relay that gives every tab a circuit of its own, wider" (the whole name on one line, inside the button). The text wraps inside the box and nothing is cut at its edges.',
          action: 'Picked Nym, then picked the installed tunnel again in the Default tunnel drop-down, without pressing Use.'
        }))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)

  it(`the tunnel popup lists the installed tunnel beside Nym and the proxy in both its panels, with its long name wrapping in its row (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, args: [NAMED_HOST_RULES], seedProfile: seedInstalledTunnel() })
    const served = await startAppServer()
    try {
      await runPhase('visual states of the tunnel popup with an installed tunnel', async (check) => {
        await activateTunnel(app)
        await visit(app, chrome, `${underName(served).origin}/`)
        const popup = await openTunnelPopup(app, chrome)
        const rowsOf = async (): Promise<string> => (await popup.locator('.tunnel-row[data-tunnel]').evaluateAll((rows) => rows.map((row) => `${(row as HTMLElement).dataset['tunnel'] ?? ''}`))).join('|')
        check('three tunnels in the person\'s order, the tunnel added to the profile after the other on top and the proxy last, each named with the site it came from', await rowsOf() === 'nym|integration|socks5' && await popup.locator('.tunnel-row[data-tunnel="integration"] .tunnel-label').textContent() === LONG_TUNNEL_NAME && await popup.locator('.tunnel-row[data-tunnel="integration"] .tunnel-from').textContent() === `from ${TUNNEL_FROM}`, await rowsOf())
        check('the popup does not scroll sideways', await popup.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
        await popup.mouse.move(1, 1)
        await state(check, app, `site-info-tunnels-integration-${scheme}`, {
          expected: 'The tunnel popup under the tunnel button of the address bar is open on its tab panel: a bold title "Tunnels" over the page\'s address, a two-part control "This tab" (selected) and "Browser-wide", then three rounded rows, each with the generic tunnel icon at the left, its name and a switch at the right, every switch off. The first reads "Nym mixnet" with the dim line "from nym.orivon.eth" under it and an "Open GUI" pill left of its switch, the third "Your proxy" with its address field under it. The second has its long name "Mixer relay that gives every tab a circuit of its own, wider" wrapped over several lines inside the row, with the dim line "from https://tunnels.long-named-site.example" under it; the switch stays at the right end, in its place, and no text runs under it or past the popup\'s edge. Under the rows a row "Always use for this site" with a switch that is off, and the one sentence under it. Nothing overlaps or is cut.',
          action: 'Visited a website on a mapped name in a profile that had a tunnel installed and active, and pressed the tunnel button.',
          ignore: [NAMED_ADDRESS, POPUP_ORIGIN]
        })

        await popup.click('#tunnel-tab-browser')
        await popup.waitForSelector('.tunnel-row[data-tunnel="integration"]')
        check('the Browser-wide panel lists the same three tunnels in the same order', await rowsOf() === 'nym|integration|socks5', await rowsOf())
        await popup.click('#tunnel-switch-integration')
        await popup.waitForSelector('#tunnel-prompt-installed')
        check('turning the installed tunnel on browser-wide asks first, naming it', (await popup.locator('#tunnel-prompt-installed').textContent())?.includes(LONG_TUNNEL_NAME) === true)
        check('the question and its buttons stay in view', await popup.evaluate(() => (document.querySelector('#tunnel-prompt-proceed') as HTMLElement).getBoundingClientRect().bottom <= window.innerHeight && document.documentElement.scrollWidth <= document.documentElement.clientWidth))
        await popup.mouse.move(1, 1)
        await state(check, app, `site-info-browser-wide-integration-ask-${scheme}`, {
          expected: 'The tunnel popup on its Browser-wide panel ("Browser-wide" selected in the two-part control), the three tunnel rows as before, the switch of the second one (the long name) now pressed, then a row "Also use for IPFS and Swarm nodes" with its switch off, and a tinted rounded box with a paragraph in dim type that starts "While all of Orivon\'s traffic goes through" and names "Mixer relay that gives every tab a circuit of its own, wider", wrapped inside the box. Under the paragraph the buttons "Cancel" and "Proceed" are fully visible. The box and the popup sit inside the window and nothing is cut off.',
          action: 'Opened the Browser-wide panel of the tunnel popup and pressed the switch of the installed tunnel, without pressing Proceed.',
          ignore: [NAMED_ADDRESS, POPUP_ORIGIN]
        })
        await popup.click('#tunnel-prompt-cancel')
        await closeSiteInfo(app, popup)
      })
    } finally {
      await closeElectron(app)
      await served.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
