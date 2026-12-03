// The check before publishing, reached through the AI agent that comes with the browser, in the real shell over the scripted models and the
// fixtures of the journey spec. A site the agent built holds a token; when the agent's announce reaches the browser's check, the person is shown
// the sheet that names the file and the line, and nothing is announced while it is up. Ask the agent publishes nothing and tells the agent what
// was found; Exclude publishes nothing and tells it which files to leave out; Publish anyway announces those exact files, and the Swarm upload of
// the same folder is not asked about again. Each answer is remembered for that content id, and the secret itself is never on the sheet.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-agent-site-scan.test.ts
import { afterAll, expect, it } from 'vitest'
import { FAKE_SECRETS } from '../../src/main/publish-scan/tests/fixtures.test-helpers.js'
import type { PublishScanReading } from '../../src/main/diagnostics/diagnostics-facts.js'
import { buildDag } from '../../src/protocols/ipfs/tests/dag.test-helpers.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { reportedAgent } from './ai-agent-panel-support.js'
import { callStep } from './builtin-agent-codes-support.js'
import { finalStep, startAgent } from './builtin-agent-task-support.js'
import {
  CONFIG, CONFIG_PATH, IPFS_WHY, FOLDER, KEEP_PLAN, SWARM_WHY, builtFiles, describedSite, keepAndPreview, keepStep, keptAs, lastRequestOf, launchJourney, peerHas,
  planOf, printing, sendTask, shortOf
} from './builtin-agent-journey-support.js'
import type { Journey, Sheet } from './builtin-agent-journey-support.js'
import { filesOfTar } from './swarm-publish-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000
const TOKEN = FAKE_SECRETS['github'] ?? ''

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const gateReading = async (journey: Journey): Promise<PublishScanReading> =>
  await journey.run.app.evaluate(() => (globalThis as unknown as { __orivonDevPublishGate: { stats: { reading: () => unknown } } }).__orivonDevPublishGate.stats.reading()) as PublishScanReading

function questionOf (sheet: Sheet | undefined): Extract<Sheet, { kind: 'question' }>['said'] {
  if (sheet?.kind !== 'question') throw new Error('this sheet was to be a question')
  return sheet.said
}

/** The calls of a task's card, one to a step, as the person reads them. */
const callsOf = (card: { readonly steps: ReadonlyArray<{ readonly calls: readonly string[] }> } | undefined): string[] => card?.steps.map((step) => step.calls[0] ?? '') ?? []

it('[app:builtin-ai-agent-declined-calls-read-as-the-persons-no] [app:builtin-ai-agent-publish-check-finding-blocks-until-the-person-answers] a finding in the folder the agent is to announce puts the browser\'s sheet in front of the person before anything is published, and Ask the agent, Exclude and Publish anyway each end the call as the person chose, with the secret on no sheet and no result', async () => {
  await runPhase('builtin-ai-agent-site-scan', async (record) => {
    const check = printing(record)
    let journey: Journey | undefined
    try {
      journey = await launchJourney()
      const { run, node, swarm } = journey
      const app = run.app
      await stubNativeDialogs(app)
      const panel = await startAgent(run)
      const provides = (cid: string): number => node.countOf(`/orivon/provide/${cid}`, 'POST')
      const nothingOut = async (cid: string): Promise<boolean> => !(await peerHas(journey!, cid)) && provides(cid) === 0 && swarm.posts('/bzz').length === 0

      // ---- 1. a built site that holds a token: the agent keeps it, and the person looks at it ----
      const filesA = builtFiles({ [CONFIG_PATH]: CONFIG })
      const keptA = await keptAs(filesA)
      const built = await sendTask(journey, panel, describedSite({ [CONFIG_PATH]: CONFIG }), 'Make me a small site about my garden, with the token in its config')
      check(`the build left the config file beside the page (${JSON.stringify(callsOf(built.card)[3])})`, (callsOf(built.card)[3] ?? '').includes('3 files') && (callsOf(built.card)[3] ?? '').includes('dist/app-config.js'))
      await sendTask(journey, panel, keepAndPreview(keptA), 'Keep the site here and let me look at it', [
        { kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }
      ])
      check('the preview of the folder is open and nothing has been scanned: keeping and looking are not leaving', await waitFor(() => findViewShowing(app, run.chrome, `https://${keptA.cid}.ipfs.orivon/`) !== undefined, 30_000) && (await gateReading(journey)).scans === 0)

      // ---- 2. Ask the agent: nothing is published, and the agent is told what was found ----
      const asked = await sendTask(journey, panel, [
        planOf('p2', [{ code: 'IPFS_0_2', function: 'provide', why: IPFS_WHY }]),
        callStep('i1', 'IPFS_0_2__provide', { cid: keptA.cid }, 'Announcing it.'),
        finalStep('I did not publish it: the check found a secret in the files, and I will not publish it unless you say so.')
      ], 'Publish it', [
        { kind: 'question', press: 'Go ahead' },
        { kind: 'confirm', press: 'Confirm' },
        { kind: 'question', press: 'Ask the agent', meanwhile: async () => { check('nothing has been announced while the check is up', await nothingOut(keptA.cid)) } }
      ])
      const sheetA = questionOf(asked.sheets[2])
      check(`the sheet is the browser's own: it says nothing is published yet, names the file and the line, offers the three answers with the safe one first, and never shows the token (${JSON.stringify([sheetA.message, sheetA.detail])})`,
        sheetA.title === 'Check before publishing' && sheetA.warning && sheetA.buttons.join() === 'Ask the agent,Exclude these files,Publish anyway' && sheetA.message === 'Nothing is published yet. In the files that would be, Orivon found 1 thing you may not want to publish.' &&
        sheetA.detail.includes('Secrets (1)\n  app-config.js (line 1): looks like a GitHub token') && !JSON.stringify(sheetA).includes(TOKEN))
      const toldA = await lastRequestOf(journey, 3)
      check(`the agent was told the answer and the kind of thing the check found, and nothing of the token itself (${JSON.stringify(toldA.slice(toldA.indexOf('<untrusted-tool-result')).slice(0, 400))})`,
        toldA.includes('{"verdict":"ask-agent","kinds":["secret"]}') && !toldA.includes(TOKEN))
      check(`the task ends with the agent saying what it did not do (${JSON.stringify(callsOf(asked.card))})`, asked.card?.state === 'done' && (asked.card.steps.at(-1)?.text ?? '').startsWith('I did not publish it'))
      check(`the card shows the announce as declined, not done, and is not headed Done (${JSON.stringify([callsOf(asked.card), asked.card?.heading])})`,
        callsOf(asked.card)[1] === 'IPFS_0_2 provide: declined refused: the person did not allow it' && asked.card?.heading === 'Nothing done after 3 steps: you said no')
      check('and nothing was announced, uploaded or named', await nothingOut(keptA.cid))
      check('asking again for the same folder is not put to the person again: the answer is remembered for that content id', await (async () => {
        const again = await sendTask(journey!, panel, [
          planOf('p2b', [{ code: 'IPFS_0_2', function: 'provide', why: IPFS_WHY }]), callStep('i1b', 'IPFS_0_2__provide', { cid: keptA.cid }, 'Announcing it again.'), finalStep('Still not published.')
        ], 'Publish it again', [{ kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }])
        return again.sheets.length === 2 && (await lastRequestOf(journey!, 3)).includes('"verdict":"ask-agent"') && await nothingOut(keptA.cid)
      })())

      // ---- 3. Exclude: nothing is published, and the agent is told which files to leave out ----
      const filesB = builtFiles({ [CONFIG_PATH]: CONFIG, 'about.html': '<!doctype html><title>About</title><p>About the garden.</p>\n' })
      const keptB = await keptAs(filesB)
      const excluded = await sendTask(journey, panel, [
        callStep('w1', 'write_file', { path: `${FOLDER}/dist/about.html`, content: filesB['about.html'] ?? '' }, 'Adding an about page to the built site.'),
        planOf('p3', [...KEEP_PLAN, { code: 'IPFS_0_2', function: 'provide', why: IPFS_WHY }]),
        keepStep(),
        callStep('i1', 'IPFS_0_2__provide', { cid: keptB.cid }, 'Announcing it.'),
        finalStep('I could not publish it with app-config.js in it. Say so and I will make a copy without it.')
      ], 'Keep a second copy with an about page and publish it', [
        { kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' },
        { kind: 'question', press: 'Exclude these files', meanwhile: async () => { check('nothing has been announced while the check is up for the second copy', await nothingOut(keptB.cid)) } }
      ])
      check(`the sheet for the second copy is the same sheet, naming the same file (${JSON.stringify(questionOf(excluded.sheets[5]).detail)})`,
        questionOf(excluded.sheets[5]).title === 'Check before publishing' && questionOf(excluded.sheets[5]).detail.includes('app-config.js (line 1): looks like a GitHub token'))
      const toldB = await lastRequestOf(journey, 5)
      check(`Exclude tells the agent the verdict and the one path to leave out (${JSON.stringify(toldB.slice(toldB.indexOf('<untrusted-tool-result')).slice(0, 300))})`, toldB.includes('"verdict":"exclude"') && toldB.includes('"paths":["app-config.js"]') && !toldB.includes(TOKEN))
      check(`the card shows the announce as declined, and the task as done because the copy was kept before it (${JSON.stringify([callsOf(excluded.card).at(-2), excluded.card?.heading])})`,
        callsOf(excluded.card).at(-2) === 'IPFS_0_2 provide: declined refused: the person did not allow it' && (excluded.card?.heading ?? '').startsWith('Done in '))
      check('and nothing was announced, uploaded or named', await nothingOut(keptB.cid))

      // ---- 4. Publish anyway: those exact files are announced, then uploaded, and the second sheet is not asked ----
      const filesC = builtFiles({ [CONFIG_PATH]: CONFIG, 'about.html': '<!doctype html><title>About us</title><p>About the garden club.</p>\n' })
      const keptC = await keptAs(filesC)
      const anyway = await sendTask(journey, panel, [
        callStep('w1', 'write_file', { path: `${FOLDER}/dist/about.html`, content: filesC['about.html'] ?? '' }, 'Changing the about page of the built site.'),
        planOf('p4', [...KEEP_PLAN, { code: 'IPFS_0_2', function: 'provide', why: IPFS_WHY }, { code: 'SWARM_0_2', function: 'upload', why: SWARM_WHY }]),
        keepStep(),
        callStep('i1', 'IPFS_0_2__provide', { cid: keptC.cid }, 'Announcing it.'),
        callStep('s1', 'SWARM_0_2__upload', { cid: keptC.cid }, 'Uploading it to Swarm.'),
        finalStep('Published to IPFS and Swarm, as you chose.')
      ], 'Keep a third copy and publish it, the config too', [
        { kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' },
        { kind: 'question', press: 'Publish anyway', meanwhile: async () => { check('nothing has been announced while the check is up for the third copy', await nothingOut(keptC.cid)) } },
        { kind: 'question', press: 'Publish' },
        { kind: 'confirm', press: 'Confirm' },
        { kind: 'question', press: 'Publish' }
      ])
      check(`after Publish anyway the next sheet is the browser's own question for the announce, and after the upload's confirmation the one for Swarm: no second check came between (${JSON.stringify(anyway.sheets.slice(5).map((sheet) => sheet.kind === 'question' ? sheet.said.title : sheet.said.headline))})`,
        anyway.sheets.slice(5).map((sheet) => sheet.kind === 'question' ? sheet.said.title : sheet.said.headline).join('|') === 'Check before publishing|Publish this site?|Call upload of Swarm|Publish this site to Swarm?')
      check(`the question names the folder in its short form (${shortOf(keptC.cid)})`, questionOf(anyway.sheets[6]).facts.join('\n').includes(`Folder: ${shortOf(keptC.cid)}`))
      check('the peer behind the relay holds the third copy, announced once', await peerHas(journey, keptC.cid) && provides(keptC.cid) === 1)
      const sent = swarm.posts('/bzz')
      const uploaded = sent[0] === undefined ? {} : filesOfTar(sent[0].body)
      check(`Swarm was sent the files the person chose to publish, the config among them, and their content id is the one that was announced (${JSON.stringify(Object.keys(uploaded))})`,
        sent.length === 1 && JSON.stringify(Object.entries(uploaded).sort()) === JSON.stringify(Object.entries(filesC).sort()) && (await buildDag(uploaded)).root.toString() === keptC.cid)
      check('and the first two copies are still out of everything', !(await peerHas(journey, keptA.cid)) && !(await peerHas(journey, keptB.cid)) && provides(keptA.cid) === 0 && provides(keptB.cid) === 0)

      // ---- 5. what the scan counted, and nothing else ----
      const reading = await gateReading(journey)
      check(`the scan counts three folders read, three held back for a secret, and the answers one by one, with the repeat of the first folder and the upload of the third as remembered (${JSON.stringify([reading.scans, reading.blocked, reading.findings, reading.answers])})`,
        reading.scans === 3 && reading.blocked === 3 && reading.findings.secret === 3 && reading.answers.publish === 1 && reading.answers.exclude === 1 && reading.answers['ask-agent'] === 1 && reading.answers.remembered === 2 && reading.answers.dismissed === 0)
      let counted = (await reportedAgent(app, run.chrome)).builtIn
      await waitFor(async () => { counted = (await reportedAgent(app, run.chrome)).builtIn; return counted?.codes?.calls['SWARM_0_2']?.ok === 1 }, 30_000)
      check(`the report counts the three announces the person held back (Ask the agent, the same again from memory, Exclude) as declined and the one they published anyway as ok (${JSON.stringify(counted?.codes?.calls['IPFS_0_2'])})`,
        counted?.codes?.calls['IPFS_0_2']?.declined === 3 && counted.codes.calls['IPFS_0_2'].denied === 0 && counted.codes.calls['SWARM_0_2']?.declined === 0)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await journey?.close()
    }
  })
}, TEST_TIMEOUT_MS)
