// Visual QA of the question panel's two warning levels, in the same way as e2e-qa-visual: each state is reached through
// the real panel (a question asked through the test seam, since no flow raises the highest level on its own yet), audited,
// compared with a machine-local baseline and written to qa-artifacts/latest/states/ for reading.
// The states: the plain warning, with no band, and the highest level, with its red "Highest risk" band, in light and in dark.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, panelFits, prepareWindow, SCHEMES, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'

/** Where a question panel names its origin: the seam's own, fixed, but masked as every consent question's is. */
const CONSENT_ORIGIN_LINE: Rect = { x: 188, y: 78, width: 240, height: 20 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

const dashboardOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().endsWith('/newtab/index.html'))

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

for (const scheme of SCHEMES) {
  it(`the question panel draws both warning levels (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual states of the warning levels', async (check) => {
        expect(await waitFor(() => dashboardOf(app) !== undefined)).toBe(true)
        await prepareWindow(app)
        const askNow = async (warning: true | 'highest'): Promise<void> => {
          await app.evaluate((_electron, level) => {
            void (globalThis as unknown as { __orivonDevAskQuestion?: (spec: unknown) => Promise<unknown> }).__orivonDevAskQuestion?.({
              kind: 'consent',
              origin: 'http://127.0.0.1:5173',
              warning: level,
              title: 'Let this page run a program on your computer?',
              message: 'This page is not from a developer Orivon knows. The program it starts can do everything you can do on this computer, and no Orivon protection applies to it. Allow it only for code you are writing yourself.',
              detail: "Run a program on your computer with everything you can do on it\nPrograms it may start: main.js\nIts files come from this page's own server, and Orivon does not check them",
              buttons: ["Don't allow", 'Allow (press twice)'],
              cancelId: 0,
              doublePress: [1],
              focus: 'dialog'
            })
          }, warning)
        }

        await askNow(true)
        const plain = await waitQuestion(app)
        await plain.waitForSelector('.q:not(.arming)')
        const plainSaid = await readQuestion(plain)
        check('the plain warning has no risk band', plainSaid.warning && (await plain.locator('.q-risk-band').count()) === 0, JSON.stringify(plainSaid))
        const plainFit = await panelFits(plain)
        check('the plain warning card sits inside its view, uncut and unscrolled', plainFit.fits, plainFit.detail)
        await state(check, app, `warning-level-plain-${scheme}`, {
          expected: 'A question panel in the warning style floats under the address pill: the origin "http://127.0.0.1:5173" as its header, the title "Let this page run a program on your computer?", a message in the warning colour, three detail lines and two buttons, Don\'t allow and Allow (press twice), the second the filled one. There is no red band across the top of the card. Text is fully inside the panel in this colour scheme and nothing is cut.',
          action: 'Asked a plain warning question through the test seam.',
          ignore: [CONSENT_ORIGIN_LINE]
        })
        await answerQuestion(app, "Don't allow")
        await delay(ABSENCE_SETTLE_MS)

        await askNow('highest')
        const highest = await waitQuestion(app)
        await highest.waitForSelector('.q:not(.arming)')
        const highestSaid = await readQuestion(highest)
        const band = (await highest.locator('.q-risk-band').allTextContents()).join('|')
        check('the highest level draws a band reading Highest risk above the title', highestSaid.warning && band === 'Highest risk', JSON.stringify({ band, said: highestSaid }))
        const highestFit = await panelFits(highest)
        check('the highest-level card sits inside its view, uncut and unscrolled', highestFit.fits, highestFit.detail)
        await state(check, app, `warning-level-highest-${scheme}`, {
          expected: 'The same question panel with a solid red band across the very top of the card, edge to edge, reading "HIGHEST RISK" in white capitals, above the origin header and the title "Let this page run a program on your computer?". The message below is drawn in red. Under it the same three detail lines and the two buttons, Don\'t allow and Allow (press twice): at this level the first, Don\'t allow, is the filled one and holds the focus, and Allow is the quiet one. The band follows the card\'s rounded top corners and nothing is cut.',
          action: 'Asked a highest-risk question through the test seam.',
          ignore: [CONSENT_ORIGIN_LINE]
        })
        await answerQuestion(app, "Don't allow")
        await delay(ABSENCE_SETTLE_MS)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
