// Visual QA of the sheet shown before a folder a site keeps is announced to the network: it names the site in the panel's header and the folder in
// its short form, says where it will be reachable, that the sites published from this browser can be linked and that it cannot be taken back,
// draws a link that opens the sealed preview of that folder, and offers Not now (in focus) and Publish (guarded for a moment after the panel
// appears). It is audited in light and in dark, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a
// reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionLinksPressed, devQuestionResults, noNativeDialogs, panelFits, pressQuestionLink, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow } from '../../../../test/support/qa-visual.js'
import type { Check, StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import type { ElectronApplication } from 'playwright'
import { NOT_NOW, PREVIEW_LINK, PUBLISH, TITLE, yesSheet } from '../../../main/announce/yes-sheet.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SHORT = `${CID.slice(0, 8)}...${CID.slice(-6)}`
const ORIGIN = 'https://garden.example'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the sheet before announcing a folder names the site and the folder, says it cannot be taken back, offers the preview and keeps Not now in focus (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the sheet before announcing a folder', async (check) => {
        await askDevQuestion(app, yesSheet(CID, ORIGIN))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the title and the two answers are there, Not now first', said.title === TITLE && said.buttons.join('|') === 'Not now|Publish', JSON.stringify([said.title, said.buttons]))
        check('the page that asks is named', said.origin.includes('garden.example'), said.origin)
        check('the folder is named in its short form and never in full', said.facts.some((fact) => fact === `Folder: ${SHORT}`) && !said.facts.join(' ').includes(CID), JSON.stringify(said.facts))
        check('it says where the folder is reachable, that the sites published from this browser can be linked, and that it cannot be taken back', said.facts.some((fact) => fact.startsWith('Reachable: from this computer')) && said.facts.some((fact) => fact.startsWith('Linkable: every site you publish from this browser')) && said.facts.some((fact) => fact.startsWith('It cannot be taken back')), JSON.stringify(said.facts))
        check('the preview link is drawn', said.link === PREVIEW_LINK, said.link)
        check('it asks in the warning look', said.warning, String(said.warning))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut, and does not scroll', fit.fits, fit.detail)
        await state(check, app, `announce-sheet-${scheme}`, {
          expected: `A question panel floats under the address pill with a warning look. Its header names the site that asks, garden.example. The heading reads "Publish this site?"; under it the sentence "This site wants to announce a folder it keeps on this computer to the IPFS network, so anyone with its address can fetch it." Four short lines follow: "Folder: ${SHORT}", "Reachable: from this computer, through the relay you set, while Orivon is running", "Linkable: every site you publish from this browser is announced under one identity, and the relay sees every visitor" and "It cannot be taken back: copies other people fetch stay with them". Under them a link reads "Open a preview of what will be published", and under the link a muted paragraph reads "Visitors do not see this computer's internet address, but the relay you set does, and every visit." Two buttons at the bottom: Not now on the left, the way out, outlined and carrying the focus ring, and Publish on the right in the filled accent style. The full content id is not shown. Nothing is cut and the card does not scroll.`,
          action: 'Asked the panel the sheet the announcer draws for a folder, through the test hook.',
          pointer: 'keep'
        })
        await pressQuestionLink(panel)
        expect(await waitFor(async () => (await devQuestionLinksPressed(app)) === 1)).toBe(true)
        check('the link did something and left the question open', (await readQuestion(panel)).buttons.join('|') === 'Not now|Publish' && (await devQuestionResults(app)).length === 0)
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Not now is the answer the announcer reads as no', (await devQuestionResults(app))[0]?.response === NOT_NOW)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the sheet before announcing a folder reads Publish as the yes (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('the answer Publish', async (check) => {
        await askDevQuestion(app, yesSheet(CID, ORIGIN))
        await answerQuestion(app, 'Publish')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Publish is the answer the announcer reads as yes', (await devQuestionResults(app))[0]?.response === PUBLISH)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
