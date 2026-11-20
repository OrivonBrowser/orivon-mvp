// Visual QA of the first-visit question of a site that declares several versions of one standard: a group the versions word,
// answer and teach alike is one row, its tag the first code and how many more it covers, its detail naming every code. The
// question is asked through the e2e build's test hook and built by the functions the browser asks with, in light and in dark,
// audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { manifestWith } from '../../src/broker/tests/index.test-helpers.js'
import type { CodeGrantPlan } from '../../src/broker/use-contracts.js'
import type { CodeFacts } from '../../src/main/consent/code-grant-words.js'
import { describeInstallPanel, installConsentQuestion } from '../../src/main/consent/install-consent-panel.js'
import type { QuestionSpec } from '../../src/main/shell/question/question-spec.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, noNativeDialogs, panelFits, readQuestion, readSwitches, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit, type FixtureServer } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'

/** The address text of a fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

let server: FixtureServer
beforeAll(async () => {
  server = await startServer((_req, res) => {
    html(res, '<!doctype html><meta charset="utf-8"><title>Fixture page</title><body style="font:16px sans-serif;margin:32px"><h1>Fixture page</h1><p>Plain content served from 127.0.0.1.</p>')
  })
})
afterAll(async () => {
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** The first-visit question of a site that declares three versions of the IPFS standard: the groups the versions word and answer alike are one row. */
function mergedCodeQuestion (): QuestionSpec {
  const group = (id: string, words: string, risk: number): CodeGrantPlan['codes'][number]['groups'][number] => ({ id, words, risk, section: 'read', alreadyGranted: false })
  const groups = [group('read', 'Read files from IPFS', 2), group('store', 'Keep files on this computer through IPFS', 4)]
  const plan: CodeGrantPlan = {
    origin: 'https://bisq.eth',
    unasked: true,
    codes: ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3'].map((code) => ({ code, known: true, declined: false, groups }))
  }
  const answer = { name: 'Orivon IPFS node', where: 'this computer', connection: { level: 2, by: 'Orivon' } } as const
  const files: CodeFacts = { title: 'IPFS', icon: 'code-storage', learns: { read: 'the content ids and paths the site asks for', store: 'the files the site adds' }, answeredBy: { read: answer, store: answer } }
  const content = describeInstallPanel('https://bisq.eth', { ...manifestWith({ fs: {} }), name: 'Bisq' }, ['fs'], undefined, [], true, { plan, factsOf: () => files })
  return installConsentQuestion(content.title, content, content.detail, { level: undefined, badge: { level: 4, by: 'Attila' } })
}

for (const scheme of SCHEMES) {
  it(`the first-visit question draws one row for a group that several declared versions of a code say alike, naming every code it covers (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the first-visit question with merged code rows', async (check) => {
        await visit(app, chrome, `${server.origin}/`)
        await askDevQuestion(app, mergedCodeQuestion())
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('three rows: a permission, then the read group and the store group, each once though three versions are declared', said.choices.length === 3 && said.choices.slice(-2).join('|') === 'Read files from IPFS|Keep files on this computer through IPFS', JSON.stringify(said))
        const tags = await panel.locator('.q-choice-tag').allTextContents()
        const details = await panel.locator('.q-choice-detail').allTextContents()
        check(`the tags name the first code and how many more each row covers (${JSON.stringify(tags)})`, tags.slice(-2).join('|') === 'IPFS_0_1 +2|IPFS_0_1 +2')
        check('each merged row opens its detail with every code it covers', details.slice(-2).every((line) => line.startsWith('Covers IPFS_0_1, IPFS_0_2, IPFS_0_3\nAnswered by Orivon IPFS node')), JSON.stringify(details))
        check('every switch starts off', (await readSwitches(panel)).every((row) => !row.on), JSON.stringify(await readSwitches(panel)))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, app, `first-visit-merged-code-rows-${scheme}`, {
          expected: 'A question panel floats under the address pill, its header naming "https://bisq.eth" with a small green shield "L4 · Attila" at the right end. Under the bold "This Web3site wants to:" there are three rows, each with a round icon, its words and a rounded risk chip at the right end: a permission row, then "Read files from IPFS" (a Low chip) and "Keep files on this computer through IPFS" (a Medium chip), each with a switch that is off. Each of the two code rows shows the small monospace tag "IPFS_0_1 +2" and, in the dim lines under its words, "Covers IPFS_0_1, IPFS_0_2, IPFS_0_3", then "Answered by Orivon IPFS node (this computer) · Integration L2 · Orivon" and what it learns. The two rows are each drawn once, though three versions are declared. The buttons read Grant all and Close. Nothing is cut at an edge.',
          action: 'Asked the panel the question a first visit draws for a site that declares three versions of one standard, through the test hook.',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(app, 'Close')
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
