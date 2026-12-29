// Visual QA of the new tab's search box, in the same way as e2e-qa-visual: each state is reached through the real UI, audited, compared with a machine-local
// baseline and written to qa-artifacts/latest/states/ for reading. The states: searching the Web3 and the Web2, over the Orivon picture and over none, in a
// wide window and in the narrowest one, in the panes of a split view, and with an address of the person's own as the Web2 engine, in light and in dark.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, SCHEMES, type Check, type StateSpec } from '../../../../test/support/qa-visual.js'
import { openTab } from '../../../../test/support/search-engine-ui-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The narrowest content width the window can be made (window-frame.ts's MIN_WINDOW_WIDTH). */
const NARROW = { width: 500, height: 800 }
/** A window whose two panes of a split view are some 320px wide each. */
const HALVES = { width: 640, height: 800 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, size?: { width: number, height: number }): Promise<void> {
  await prepareWindow(app, size)
  checkState(check, await captureState(app, name, spec))
}

async function newTabOf (app: ElectronApplication): Promise<Page> {
  const find = (): Page | undefined => app.windows().find((page) => page.url().endsWith('/newtab/index.html'))
  expect(await waitFor(() => find() !== undefined)).toBe(true)
  const page = find() as Page
  await page.waitForSelector('html[data-settled="1"]')
  return page
}
const labelled = async (page: Page, words: string): Promise<boolean> => await waitFor(async () => (await page.getAttribute('#search-switch', 'aria-label'))?.startsWith(words) === true)

const BOX = 'In the search box, from the left: the DuckDuckGo duck, two small arrows one above the other pointing left and right, and the indigo Orivon Search magnifying glass; then the words "Search or enter address", and at the right end a small pill'

for (const scheme of SCHEMES) {
  it(`the new tab's search box shows which engine it searches with and a pill of the mode, in both modes, wide and narrow (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await runPhase('visual states of the search box', async (check) => {
        const page = await newTabOf(app)
        check('Orivon Search is in use', await labelled(page, 'Searching Web3 with Orivon Search.'))
        await state(check, app, `new-tab-search-web3-${scheme}`, {
          expected: `The new-tab dashboard over the Orivon picture. ${BOX} with a green dot that reads "Web3" in green. The Orivon Search icon sits on a white round plate at full strength; the duck is smaller, on a dimmed plate, and still told for a duck. The address bar's own Web3 chip, above, is indigo as before.`,
          action: 'Opened a new tab on a fresh profile.'
        })
        await state(check, app, `new-tab-search-web3-narrow-${scheme}`, {
          expected: 'The same page in the narrowest window: the switch, the words of the field and the green Web3 pill are whole, on one line, and none touches another.',
          action: 'Made the window as narrow as it goes.'
        }, NARROW)
        await prepareWindow(app)
        await page.click('#search-switch')
        check('DuckDuckGo is in use', await labelled(page, 'Searching Web2 with DuckDuckGo.'))
        await state(check, app, `new-tab-search-web2-${scheme}`, {
          expected: `The same page. ${BOX} with an orange dot that reads "Web2" in orange. The duck now sits on the white round plate in its own colours, and the Orivon Search icon is smaller, on a dimmed plate, and still plainly there; neither moved. The address bar's own chip, above, reads Web2 in grey as before.`,
          action: 'Pressed the switch of the search box.'
        })
        await page.evaluate(() => { document.documentElement.dataset['background'] = 'none' })
        await state(check, app, `new-tab-search-web2-narrow-no-picture-${scheme}`, {
          expected: 'The narrowest window with no picture, on the plain base colour: the switch with the duck on its plate, the field\'s words and the orange Web2 pill are whole and readable on one line.',
          action: 'Switched the page to the no-picture background, as the Settings choice does, in the narrowest window.'
        }, NARROW)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the new tab's search box keeps room to type in a pane of a split view, with the pill and then the engine not in use left out (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual states in a split view', async (check) => {
        const page = await newTabOf(app)
        check('Orivon Search is in use', await labelled(page, 'Searching Web3 with Orivon Search.'))
        const measured = async (): Promise<{ page: number, field: number, engines: number, pill: boolean, overflows: boolean }> => await page.evaluate(() => ({
          page: window.innerWidth,
          field: (document.querySelector('#search-input') as HTMLElement).getBoundingClientRect().width,
          engines: [...document.querySelectorAll<HTMLElement>('.search-engine')].filter((engine) => engine.offsetWidth > 0).length,
          pill: (document.querySelector('#search-mode-mark') as HTMLElement).offsetWidth > 0,
          overflows: document.documentElement.scrollWidth > window.innerWidth
        }))
        await openTab(app, chrome)
        await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('split.toggle') })
        await prepareWindow(app, HALVES)
        check('the pane is narrower than the pill needs', await waitFor(async () => { const { page: width } = await measured(); return width > 270 && width <= 360 }), JSON.stringify(await measured()))
        const half = await measured()
        check('both engines stay, the pill goes and the field has room', half.engines === 2 && !half.pill && half.field >= 100 && !half.overflows, JSON.stringify(half))
        await state(check, app, `new-tab-search-split-${scheme}`, {
          expected: 'Two new tabs side by side, each some 320px wide. Each search box holds the duck on its dimmed plate, the two arrows, the Orivon Search icon on its white plate, and the start of the field\'s words. There is no pill, and nothing leaves a box.',
          action: 'Opened a second new tab and a split view in a window of 640px.'
        }, HALVES)
        await prepareWindow(app, NARROW)
        check('the pane is as narrow as it goes', await waitFor(async () => (await measured()).page <= 270), JSON.stringify(await measured()))
        const least = await measured()
        check('the engine in use stays alone and the field has room', least.engines === 1 && !least.pill && least.field >= 100 && !least.overflows, JSON.stringify(least))
        await state(check, app, `new-tab-search-split-narrow-${scheme}`, {
          expected: 'The same in the narrowest window: each search box holds the Orivon Search icon on its white plate alone and the start of the field\'s words, cut where the field ends. Nothing leaves a box.',
          action: 'Made the window as narrow as it goes.'
        }, NARROW)
        await page.click('#search-switch')
        check('a press still switches, to the other engine\'s icon', await labelled(page, 'Searching Web2 with DuckDuckGo.') && (await measured()).engines === 1)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the new tab's search box draws a globe for a Web2 address of the person's own, and its focus when it is reached by keyboard (${scheme})`, async () => {
    const seedProfile = async (dir: string): Promise<void> => {
      await mkdir(dir, { recursive: true })
      writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'search.mode': 'web2', 'search.engine': 'custom', 'search.customUrl': 'https://search.example/?q=%s' } }))
    }
    const { app } = await launchShell({ scheme, seedProfile })
    try {
      await runPhase('visual state of an address of the person\'s own', async (check) => {
        const page = await newTabOf(app)
        check('the address is in use', await labelled(page, 'Searching Web2.'))
        await page.focus('#search-input')
        await page.keyboard.press('Shift+Tab')
        await state(check, app, `new-tab-search-own-address-${scheme}`, {
          expected: 'The new-tab dashboard. The search box starts with a dark line-drawn globe on a white round plate, the two arrows and the smaller, dimmed Orivon Search icon on its plate, inside an indigo focus ring around the switch alone; the pill at the right end reads "Web2" in orange.',
          action: 'Started with an address of the person\'s own as the Web2 engine and moved the keyboard from the field back to the switch.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
