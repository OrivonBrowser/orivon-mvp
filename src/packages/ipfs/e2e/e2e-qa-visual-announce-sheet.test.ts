// Visual QA of the sheet shown before a folder a site keeps is announced to the network, which is the confirm-each-call gate's: it names the site in the panel's header, the standard,
// the folder in its short form and what the integration learns, says that it may not be possible to take back, and offers Not now (in focus) and Allow (guarded for a moment after the
// panel appears). It is audited in light and in dark, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow } from '../../../../test/support/qa-visual.js'
import type { Check, StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import type { ElectronApplication } from 'playwright'
import { readFileSync } from 'node:fs'
import { ALLOW, NOT_NOW, TITLE, confirmSheet, shortAddress } from '../../../main/standards/confirm-each-call/confirm-sheet.js'
import type { ConfirmedCall } from '../../../standards/registry.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const ORIGIN = 'https://garden.example'
/** What the gate asks, from the standard's own words for the group that publishes: the sheet is made of them and the browser's, never the caller's. */
const MODULE = JSON.parse(readFileSync(new URL('../../../standards/official/ipfs-0-2.json', import.meta.url), 'utf8')) as { title: string, groups: { publish: { words: string, learns: string, privacy: string, risk: number } } }
const CONFIRMED: ConfirmedCall = { moduleCode: 'IPFS_0_2', title: MODULE.title, group: 'publish', words: MODULE.groups.publish.words, learns: MODULE.groups.publish.learns, privacy: MODULE.groups.publish.privacy, risk: MODULE.groups.publish.risk, address: CID }

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the sheet before announcing a folder is the gate's: it names the site, the standard and the folder, says it may not be taken back, and keeps Not now in focus (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the sheet before announcing a folder', async (check) => {
        await askDevQuestion(app, confirmSheet(CONFIRMED, { origin: ORIGIN }))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the title and the two answers are there, Not now first', said.title === TITLE && said.buttons.join('|') === 'Not now|Allow', JSON.stringify([said.title, said.buttons]))
        check('the page that asks is named', said.origin.includes('garden.example'), said.origin)
        check('what the site asks to do is the standard\'s own words, and that it may not be taken back', said.message.includes(`asks to: ${CONFIRMED.words}.`) && said.message.includes('may not be possible to take back'), said.message)
        check('the standard and the folder are named, the folder in its short form and never in full', said.facts.includes(`Standard: ${MODULE.title}`) && said.facts.includes(`Address: ${shortAddress(CID)}`) && !said.facts.join(' ').includes(CID), JSON.stringify(said.facts))
        check('it says what this tells about the person: visitors and the network may see the network address of this computer even with a relay set, the relay set sees every visit, and every site published from this browser shares one identity', said.detail === `What this tells about you: ${CONFIRMED.privacy}` && said.detail.includes('which sees every visit') && said.detail.includes('shares one identity') && said.detail.includes('may see this computer\'s network address, even with a relay you set'), said.detail)
        check('it says what the integration learns', said.facts.some((fact) => fact === `What the integration learns: ${CONFIRMED.learns}`), JSON.stringify(said.facts))
        check('it asks in the warning look', said.warning, String(said.warning))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut, and does not scroll', fit.fits, fit.detail)
        await state(check, app, `announce-sheet-${scheme}`, {
          expected: 'A question panel floats under the address pill with a warning look. Its header names the site that asks, garden.example. The heading reads "Allow this?"; under it the sentence "This site asks to: Publish files from this computer to the IPFS network. What it does may not be possible to take back."; then what this tells about the person, and three lines of facts: the standard, the folder in its short form (the first 14 characters, three dots, the last 10) and what the integration learns. Two buttons close the card, Not now first and in focus, and Allow, which is guarded for a moment. Nothing overflows or is cut.',
          action: 'Asked the panel the sheet the gate draws for a call that publishes a folder, through the test hook.',
          pointer: 'keep'
        })
        await answerQuestion(app, 'Not now')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Not now is the answer the gate reads as no', (await devQuestionResults(app))[0]?.response === NOT_NOW)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the sheet before announcing a folder reads Allow as the yes (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('the answer Allow', async (check) => {
        await askDevQuestion(app, confirmSheet(CONFIRMED, { origin: ORIGIN }))
        await answerQuestion(app, 'Allow')
        expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
        check('Allow is the answer the gate reads as yes', (await devQuestionResults(app))[0]?.response === ALLOW)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
