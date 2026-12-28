// Visual QA of the new tab's "Update Orivon" button, in the same way as e2e-qa-visual: each state is reached through the
// real UI, audited, compared with a machine-local baseline and written to qa-artifacts/latest/states/ for reading.
// The states: the button at the page's top left over the Orivon picture, and over no picture, in light and in dark; and, with the
// dashboard notice bar over the page as well, the button under the bar at the narrowest window and at a wide one, in light and in dark.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { OFFERED_RELEASE, seedFailedDashboard, showNoticeAndUpdate } from '../support/new-tab-notice-support.js'
import { captureState, checkState, prepareWindow, SCHEMES, type Check, type StateSpec } from '../support/qa-visual.js'
import { ABSENCE_SETTLE_MS, waitFor } from '../support/smoke-helpers.mjs'

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec, size?: { width: number, height: number }): Promise<void> {
  await prepareWindow(app, size)
  checkState(check, await captureState(app, name, spec))
}

const dashboardOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().endsWith('/newtab/index.html'))

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

for (const scheme of SCHEMES) {
  it(`the new tab shows the Update Orivon button at its top left while a release is on offer, readable on the picture and on none (${scheme})`, async () => {
    const { app } = await launchShell({ scheme, env: { ORIVON_TEST_UPDATE_RELEASE: 'v99.0.0' } })
    try {
      await runPhase('visual state of the update button', async (check) => {
        expect(await waitFor(() => dashboardOf(app) !== undefined)).toBe(true)
        const dashboard = dashboardOf(app) as Page
        await dashboard.waitForSelector('html[data-settled="1"]')
        await stubNativeDialogs(app)
        await app.evaluate(async () => { await (globalThis as unknown as { __orivonDevUpdateCheckNow?: () => Promise<void> }).__orivonDevUpdateCheckNow?.() })
        await dashboard.waitForSelector('#update-pill:not([hidden])')
        // A window the system gives the keyboard (a macOS runner) is asked at once, one it does not (Windows, headless Linux) is not:
        // absence cannot be polled for, so settle once, and answer a question that came before the capture, which is about the button.
        if (await waitFor(async () => !(await questionGone(app)), ABSENCE_SETTLE_MS * 2)) {
          await answerQuestion(app, 'Not now')
          expect(await waitFor(async () => await questionGone(app))).toBe(true)
        }
        check('the button names the release and the running version in its tooltip', /^Orivon 99\.0\.0 is available\. You have \d+\.\d+\.\d+/.test(await dashboard.getAttribute('#update-pill', 'title') ?? ''))
        await state(check, app, `update-pill-${scheme}`, {
          expected: 'The new-tab dashboard as it is with no release on offer, no question panel over it, and in its top left corner, 16px in from the window edges, a small accent-filled (indigo) pill with an upward arrow in a circle and the white text "Update Orivon"; it is whole, vertically centred in its own height, clear of the Orivon mark and the search box, and the Report a bug pill is still at the bottom left.',
          action: 'Pointed the update check at a release newer than the running one, ran the check and, where a question about it opened, answered Not now.'
        })
        await dashboard.evaluate(() => { document.documentElement.dataset['background'] = 'none' })
        await state(check, app, `update-pill-no-picture-${scheme}`, {
          expected: 'The dashboard on its plain base colour (no picture), with the same indigo "Update Orivon" pill in its top left corner, whole and readable.',
          action: 'Switched the page to the no-picture background, as the Settings choice does.'
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}

/** The narrowest content width the window can be made (window-frame.ts's MIN_WINDOW_WIDTH), and a wide one. */
const NARROW = { width: 500, height: 800 }
const WIDE = { width: 1280, height: 800 }

for (const scheme of SCHEMES) {
  it(`the new tab keeps the Update Orivon button under the dashboard notice bar, whole and pressable, in the narrowest window and a wide one (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seedFailedDashboard, env: { ORIVON_TEST_UPDATE_RELEASE: OFFERED_RELEASE } })
    try {
      await runPhase('visual state of the update button under the notice bar', async (check) => {
        const dashboard = await showNoticeAndUpdate(app, chrome)
        await prepareWindow(app, NARROW)
        check('the window is as narrow as it goes', await dashboard.evaluate(() => window.innerWidth) === NARROW.width)
        check('the button is under the bar', await dashboard.evaluate(() => {
          const bar = (document.querySelector('#dashboard-notice') as HTMLElement).getBoundingClientRect()
          const pill = (document.querySelector('#update-pill') as HTMLElement).getBoundingClientRect()
          return pill.left === 16 && pill.top === bar.bottom + 16
        }))
        await state(check, app, `update-pill-notice-narrow-${scheme}`, {
          expected: 'The new-tab dashboard in the narrowest window, with the dashboard notice bar across the top in the page\'s own surface colour: the words "Your dashboard (site.example) could not load. Showing Orivon\'s new tab." whole, and the two small buttons "Try again" and "Change", all three whole and readable, wrapped onto as many centred lines as the width needs. Under the bar\'s bottom border, 16px in from the left edge and 16px below it, the small indigo pill with an upward arrow in a circle and the white text "Update Orivon", whole. The pill covers no word and no button of the bar and the bar covers none of the pill, and the Orivon mark, name and search box start below the pill. The Report a bug pill is still at the bottom left.',
          action: 'Started with a chosen dashboard whose files are not on disk, opened a new tab, pointed the update check at a newer release, ran it, answered Not now where a question opened, and made the window as narrow as it goes.'
        }, NARROW)
        await state(check, app, `update-pill-notice-wide-${scheme}`, {
          expected: 'The same dashboard in a wide window: the notice bar across the top with its words "Your dashboard (site.example) could not load. Showing Orivon\'s new tab." and the buttons "Try again" and "Change" centred on one line, all whole. Under the bar\'s bottom border, 16px in from the left edge and 16px below it, the small indigo "Update Orivon" pill, whole. Neither covers the other, the Orivon mark and search box are below the pill, and the Report a bug pill is still at the bottom left.',
          action: 'Made the window wide again.'
        }, WIDE)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
