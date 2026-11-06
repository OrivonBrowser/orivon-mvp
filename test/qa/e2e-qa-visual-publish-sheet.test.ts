// Visual QA of the sheet shown before a folder is published: it names what the scan found by kind, file and line, lists the other servers the
// pages would load apart from the findings, and offers three answers, Exclude in focus and Publish anyway behind a second press. A short list and
// a list long enough to be cut ("and N more") are each audited in light and in dark, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow } from '../support/qa-visual.js'
import type { Check, StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import type { ElectronApplication } from 'playwright'
import { sheetOf, SHEET_LINES } from '../../src/main/publish-scan/sheet.js'
import type { Finding } from '../../src/main/publish-scan/types.js'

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

const block = (kind: Finding['kind'], path: string, reason: string, line?: number): Finding => ({ kind, severity: 'block', path, reason, ...(line === undefined ? {} : { line }) })
const warn = (path: string, origin: string): Finding => ({ kind: 'other-server', severity: 'warn', path, reason: `a visitor's browser would load ${origin}` })

const SHORT: Finding[] = [
  block('secret', 'app/config.js', 'looks like a GitHub token', 12),
  block('location', 'photos/team.jpg', 'GPS position data in the photo (EXIF): it says where the photo was taken'),
  block('source-map', 'assets/app.js.map', 'a source map file: it carries the original source of a built file'),
  warn('index.html', 'https://cdn.example.org')
]

const LONG: Finding[] = [
  ...Array.from({ length: 4 }, (_, i) => block('secret', `src/env-${String(i)}.js`, 'looks like an AWS access key or secret', i + 3)),
  ...Array.from({ length: 6 }, (_, i) => block('image-metadata', `photos/day-${String(i)}.jpg`, 'EXIF (camera, date) metadata inside the image')),
  ...Array.from({ length: 8 }, (_, i) => block('source-map', `assets/chunk-${String(i)}.js.map`, 'a source map file: it carries the original source of a built file')),
  block('limit', '', 'the site holds more than 2000 files; the rest are unchecked'),
  warn('index.html', 'https://cdn.example.org'),
  warn('index.html', 'https://fonts.example.net')
]

for (const scheme of SCHEMES) {
  it(`the sheet before publishing names a secret, a photo's position and a source map, and lists the other servers apart (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the sheet before publishing with a short list', async (check) => {
        await askDevQuestion(app, sheetOf(SHORT))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the title and the three answers are there, in order', said.title === 'Check before publishing' && said.buttons.join('|') === 'Ask the agent|Exclude these files|Publish anyway', JSON.stringify(said.buttons))
        check('each finding is named by file and line', said.detail.includes('app/config.js (line 12): looks like a GitHub token') && said.detail.includes('photos/team.jpg:') && said.detail.includes('assets/app.js.map:'), said.detail)
        check('the other server is listed apart as not blocking', said.detail.includes('Not blocking: other servers a visitor would reach\n  https://cdn.example.org (in index.html)'), said.detail)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut, and its list does not need to scroll', fit.fits, fit.detail)
        await state(check, app, `publish-sheet-short-${scheme}`, {
          expected: 'A question panel floats under the address pill with a warning look. Its heading reads "Check before publishing"; under it the sentence "Nothing is published yet. In the files that would be, Orivon found 3 things you may not want to publish." A grey block lists three groups, each with a heading and its count and an indented line: "Secrets (1)" with "app/config.js (line 12): looks like a GitHub token", "Where a photo was taken (1)" with "photos/team.jpg: GPS position data in the photo (EXIF): it says where the photo was taken", "Source maps (1)" with "assets/app.js.map: a source map file: it carries the original source of a built file". Then "Not blocking: other servers a visitor would reach" with "https://cdn.example.org (in index.html)", and a closing paragraph saying what Exclude, Publish anyway and Ask the agent each do. Three buttons at the bottom: Ask the agent, Exclude these files (the filled main button, with the focus ring) and Publish anyway (not filled, asking for a second press). No secret is shown, only the kind of token. Nothing is cut and the block does not scroll.',
          action: 'Asked the panel the sheet the gate draws for a short list of findings, through the test hook.',
          pointer: 'keep'
        })
        await answerQuestion(app, 'Exclude these files')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Exclude is the answer the gate reads', (await devQuestionResults(app))[0]?.response === 0)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the sheet before publishing cuts a long list and says how many more, and still fits its view (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the sheet before publishing with a long list', async (check) => {
        await askDevQuestion(app, sheetOf(LONG))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        const listed = said.detail.split('\n').filter((line) => line.startsWith('  ') && !line.startsWith('  https://')).length
        check(`${String(SHEET_LINES)} findings are listed, then the number left out`, listed === SHEET_LINES && said.detail.includes(`and ${String(LONG.filter((finding) => finding.severity === 'block').length - SHEET_LINES)} more`), said.detail)
        check('a limit is a finding of its own, under its own heading, and is not what the cut leaves out', said.detail.includes('Not checked (limits) (1)\n  The site: the site holds more than 2000 files'), said.detail)
        const fit = await panelFits(panel)
        check('the card sits inside its view and the list scrolls inside the card', fit.fits, fit.detail)
        await state(check, app, `publish-sheet-long-${scheme}`, {
          expected: 'The same panel with a long list: the heading "Check before publishing" and a sentence saying 19 things were found. The grey block lists fourteen findings under their group headings (Secrets with four AWS lines, "Not checked (limits)" with the one line about the site holding more than 2000 files, "Details inside photos" with six, "Source maps" with the first three of eight), then a line "and 5 more". Then "Not blocking: other servers a visitor would reach" with two origins, and the closing paragraph. The grey block is taller than the space it has, so it scrolls inside the card and shows a scrollbar on its right edge, and its first lines are Secrets, the limits line and the start of Details inside photos. The three buttons stay at the bottom of the card, all visible, with Exclude filled and focused; the card ends above the bottom of the view. The list is the longest the sheet draws.',
          action: 'Asked the panel the sheet the gate draws for nineteen blocking findings and two warnings, through the test hook.',
          pointer: 'keep'
        })
        await answerQuestion(app, 'Ask the agent')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
