// The AI agent that comes with the browser reaches the world only through tools made from the codes the person allowed it, in the real shell, over the
// scripted models of test/apps/integrations/scripted-model/ and a fixture that stands in for the IPFS node. The tools offered are the functions of the
// groups the person left on in the first question, and none for a code or a group they switched off; a read of the node at an address the person wrote runs with no question and its
// result reaches the model as data; a write needs the plan card and then the person's press on its own sheet; Not now and Reject reach the model as
// words saying the person did not allow it, and the task goes on; a call whose arguments do not fit is never sent; and the bug report counts the calls
// by code and by how they ended and never says what they were.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/agent/e2e/e2e-builtin-ai-agent-codes.test.ts
import { afterAll, expect, it } from 'vitest'
import { AGENT_NAME, AGENT_ADDRESS } from '../integration/declaration.js'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { reportedAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { lastAnswer, say, reportedCounts } from './builtin-agent-support.js'
import { CHANGES, NOTE, PLAN_MESSAGE, READS, WHY, agentBox, callStep, cidOf, launchWithNode, newCard, planCard, requestsTo, startAgentWithout } from './builtin-agent-codes-support.js'
import type { CodesRun } from './builtin-agent-codes-support.js'
import { WORKSPACE_TOOLS, cardsOf, finalStep, queueScripts, startAgent } from './builtin-agent-task-support.js'
import { modelWhen } from '../../../../test/integrations/model-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Each check is also printed as it is made, so a step that throws later still leaves the verdicts before it. */
const printing = (record: (name: string, pass: boolean, detail?: string) => void) => (name: string, pass: boolean, detail?: string): void => {
  console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
  record(name, pass, detail)
}

/** The bug report's preview, as text. */
const previewOf = async (launched: CodesRun): Promise<string> => {
  const report = launched.run.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  return report === undefined ? '' : ((await report.locator('#report-preview').textContent()) ?? '')
}

const GROUPS = [...READS, ...CHANGES]
/** Those the person switches off in the first spec. */
const SWITCHED_OFF = ['Change where your names point', 'Keep files on this computer through IPFS', 'Read files from Swarm', 'Publish files to Swarm', 'Keep files on your Swarm node']
/** The tools the model is offered with the others on, in the order of the codes and of the functions of each. */
const TOOLS_LEFT = [
  WORKSPACE_TOOLS, 'WEB_FETCH_0_1__fetchText', 'NAMES_0_2__resolve', 'IPFS_0_2__get', 'IPFS_0_2__stat', 'IPFS_0_2__previewOpen',
  'IPFS_0_2__provide', 'IPFS_0_2__unprovide', 'IPFS_0_2__published', 'IPFS_0_2__keyCreate', 'IPFS_0_2__namePublish', 'plan'
].join()

it('[app:builtin-ai-agent-tools-are-the-functions-of-the-groups-the-person-allowed] [app:builtin-ai-agent-is-added-with-only-what-reads] [app:builtin-ai-agent-instructions-name-the-groups-that-are-off] the model is offered one tool for each function of a group left on in the first question, and none for a group or a code switched off, and is told which groups are off', async () => {
  await runPhase('builtin-ai-agent-code-tools', async (record) => {
    const check = printing(record)
    let launched: CodesRun | undefined
    try {
      launched = await launchWithNode()
      const { run } = launched
      await stubNativeDialogs(run.app)

      // ---- 1. the first question has a row for each group of the four codes; all are switched on, then four are switched off ----
      const { panel, rows } = await startAgentWithout(run, SWITCHED_OFF)
      check(`the question has a row for each group of the four codes (${JSON.stringify(rows.map((row) => row.text))})`, GROUPS.every((words) => rows.some((row) => row.text.includes(words))))
      check('and a group that only reads starts on, while each that changes a name, keeps files or publishes starts off', READS.every((words) => rows.filter((row) => row.text.includes(words)).every((row) => row.on)) && CHANGES.every((words) => rows.filter((row) => row.text.includes(words)).every((row) => !row.on)))

      // ---- 2. the model is offered the functions of the groups left on, and the plan tool ----
      await run.reset()
      await say(panel, 'script:plain')
      check('a message is answered', await waitFor(async () => (await lastAnswer(panel)) === 'Hello, world', 30_000))
      const asked = (await modelWhen(run, 'a', (state) => state.requests.length >= 1)).requests[0]
      check(`the tools are the workspace's, one for each function of the groups left on, and the plan tool (${JSON.stringify(asked?.tools)})`, asked?.tools.join() === TOOLS_LEFT)
      check('and none for the Swarm code, nor for keeping files on IPFS, nor for changing where a name points', asked !== undefined && !asked.tools.some((name) => name.startsWith('SWARM_0_4') || name === 'publish_folder' || name === 'IPFS_0_2__add' || name === 'IPFS_0_2__pin' || name === 'NAMES_0_2__setRecord'))
      const told = asked?.instructionsFull ?? ''
      check(`the instructions name each group switched off, in the browser's words and with its code, and where the person turns one on (${told.slice(told.indexOf('These groups are off'))})`, [
        'Change where your names point (NAMES_0_2)', 'Keep files on this computer through IPFS (IPFS_0_2)',
        'Read files from Swarm (SWARM_0_4)', 'Publish files to Swarm (SWARM_0_4)', 'Keep files on your Swarm node (SWARM_0_4)', `the person turns it on in the entry of ${AGENT_NAME} under Integrations in Settings`
      ].every((words) => told.includes(words)))
      check('and none of a group left on, and the whole code switched off is named as one the agent may not use', ['Read web pages as text', 'Look up names such as bisq.eth', 'Read files from IPFS (', 'Show you a preview', 'Publish files from this computer to the IPFS network', 'Keep a lasting IPFS address'].every((words) => !told.includes(words)) && told.includes('You are not allowed to use SWARM_0_4'))
      check('no native message box was opened', (await noNativeDialogs(run.app)).length === 0)
    } finally {
      await launched?.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:builtin-ai-agent-code-reads-run-with-no-question-and-reach-the-model-as-data] [app:builtin-ai-agent-code-writes-need-a-plan-card-and-a-press] [app:builtin-ai-agent-code-refusals-reach-the-model-as-words-and-the-task-goes-on] [app:builtin-ai-agent-code-calls-are-checked-before-they-are-sent] [app:builtin-ai-agent-code-calls-reach-the-report-as-counts] a read of the node runs with no question, a write needs the plan card and its own sheet, Not now and Reject reach the model as words and the task goes on, a call that does not fit is never sent, and the report counts them and never says what they were', async () => {
  await runPhase('builtin-ai-agent-code-calls', async (record) => {
    const check = printing(record)
    let launched: CodesRun | undefined
    try {
      launched = await launchWithNode()
      const { run, node, docs } = launched
      const app = run.app
      await stubNativeDialogs(app)
      const panel = await startAgent(run)
      const noteCid = await cidOf(Buffer.from(NOTE))
      const added = (): number => requestsTo(node, '/orivon/add')
      const sent = Buffer.from(NOTE).toString('base64')
      const plan = (why: string): Record<string, unknown> => ({ steps: [{ code: 'IPFS_0_2', function: 'add', why }] })
      const lastRequestOf = async (number: number): Promise<string> => (await modelWhen(run, 'a', (state) => state.requests.length >= number)).requests[number - 1]?.lastFull ?? ''

      // ---- 1. a read of the node: no card, no sheet, and its result is data to the model ----
      await run.reset()
      await queueScripts(run, [callStep('read-1', 'IPFS_0_2__get', { cid: docs, path: 'note.txt' }, 'Reading the note.'), finalStep('The note is read.')])
      let cards = (await cardsOf(panel)).length
      await say(panel, `Read the note at ipfs://${docs}/note.txt`)
      const asked = await waitQuestion(app)
      await asked.waitForSelector('.q:not(.arming)')
      check('the content id the person wrote is asked about, in full', (await readQuestion(asked)).detail === `ipfs://${docs}/note.txt`)
      await answerQuestion(app, 'Allow once')
      const read = await newCard(panel, cards, 'done')
      check(`the task is done in two steps with the call shown as the code, the function and how it ended (${JSON.stringify(read?.steps.map((step) => step.calls))})`, read?.heading === 'Done in 2 steps' && read.steps[0]?.calls.join() === 'IPFS_0_2 get: done')
      check('and no card and no sheet is asked of the person for the read', await questionGone(app) && await confirmGone(app))
      const afterRead = await lastRequestOf(2)
      check(`the model read the note inside the words that say it is data (${afterRead.slice(0, 120)})`, afterRead.startsWith('UNTRUSTED DATA.') && afterRead.includes('"read-1" to the tool "IPFS_0_2__get"') && afterRead.includes(NOTE))
      check('and the card shows no argument and no word of the note', JSON.stringify(read).includes(NOTE) === false && JSON.stringify(read).includes(docs) === false)

      // ---- 2. a write: the plan card first, then the sheet; the call goes out only on the press ----
      await run.reset()
      await queueScripts(run, [callStep('plan-1', 'plan', plan(WHY), 'Planning.'), callStep('add-1', 'IPFS_0_2__add', { bytes: sent, name: 'note.txt' }, 'Keeping it.'), finalStep('The note is kept.')])
      cards = (await cardsOf(panel)).length
      await say(panel, 'Keep the note')
      const first = await planCard(app)
      check(`the plan is a card that names the agent and the step in the group's own words (${JSON.stringify([first.title, first.detail])})`, first.title === `${AGENT_NAME} plans these steps` && first.detail.includes('Keep files on this computer through IPFS (add), asks you each time'))
      check('and shows the agent\'s reason as its own words, with Not now first and Go ahead second', first.detail.includes(`The agent says: "${WHY}"`) && first.buttons.join() === 'Not now,Go ahead')
      check(`the message says what the card is and names no agent, and the facts count the steps in words (${JSON.stringify([first.message, first.facts])})`,
        first.message === PLAN_MESSAGE && first.facts.join('|') === `Agent: ${AGENT_NAME} from ${AGENT_ADDRESS}|Steps: 1, and it asks you each time`)
      await answerQuestion(app, 'Go ahead')
      const sheet = await waitConfirm(app)
      const facts = await readConfirm(sheet)
      const reason = await agentBox(sheet)
      check(`the write is a sheet that names the agent as the asker and shows the browser's facts (${facts.asker} / ${facts.headline})`, facts.asker.includes(`AI agent: ${AGENT_NAME}`) && facts.headline.includes('note.txt'))
      check(`with the agent's reason apart under a caption that says it is the agent's (${JSON.stringify(reason)})`, reason.words === WHY && /AI agent says/.test(reason.caption))
      check('and nothing has been added to the node before the person presses', added() === 0)
      await pressConfirm(sheet)
      const kept = await newCard(panel, cards, 'done')
      check(`the task is done in three steps: the plan, then the call (${JSON.stringify(kept?.steps.map((step) => step.calls))})`, kept?.heading === 'Done in 3 steps' && kept.steps[0]?.calls.join() === 'plan: done the person allowed it' && kept.steps[1]?.calls.join() === 'IPFS_0_2 add: done')
      check('the node holds the note once', added() === 1)
      const afterAdd = await lastRequestOf(3)
      check(`and the model was given the content id inside the data marker (${afterAdd.slice(0, 120)})`, afterAdd.startsWith('UNTRUSTED DATA.') && afterAdd.includes(noteCid))

      // ---- 3. Not now on the plan: the model reads that the person did not allow it, nothing is asked after, and the task goes on ----
      await run.reset()
      await queueScripts(run, [callStep('plan-2', 'plan', plan('Keep the note again.'), 'Planning.'), finalStep('I did not keep it.')])
      cards = (await cardsOf(panel)).length
      await say(panel, 'Keep the note again')
      await planCard(app)
      await answerQuestion(app, 'Not now')
      const declined = await newCard(panel, cards, 'done')
      check(`the task goes on and ends in two steps, the plan shown as declined and the card not headed Done (${JSON.stringify([declined?.heading, declined?.steps.map((step) => step.calls)])})`, declined?.heading === 'Nothing done after 2 steps: you said no' && declined.steps[0]?.calls.join() === 'plan: declined the person did not allow it')
      const afterNotNow = await lastRequestOf(2)
      check(`the model read that the person did not allow the plan (${afterNotNow.slice(0, 160)})`, afterNotNow.startsWith('UNTRUSTED DATA.') && afterNotNow.includes('The person did not allow this plan'))
      check('and nothing more was asked or added', await questionGone(app) && await confirmGone(app) && added() === 1)

      // ---- 4. Reject on the sheet: the call is not made, the model reads that the person did not allow it, and the task goes on ----
      await run.reset()
      await queueScripts(run, [callStep('plan-3', 'plan', plan('Keep the note a third time.'), 'Planning.'), callStep('add-2', 'IPFS_0_2__add', { bytes: sent, name: 'note.txt' }, 'Keeping it.'), finalStep('I did not keep it.')])
      cards = (await cardsOf(panel)).length
      await say(panel, 'Keep the note a third time')
      await planCard(app)
      await answerQuestion(app, 'Go ahead')
      await pressReject(await waitConfirm(app))
      const rejected = await newCard(panel, cards, 'done')
      check(`the task ends in three steps, the call shown as declined and the card not headed Done (${JSON.stringify([rejected?.heading, rejected?.steps.map((step) => step.calls)])})`, rejected?.heading === 'Nothing done after 3 steps: you said no' && rejected.steps[1]?.calls.join() === 'IPFS_0_2 add: declined refused: the person did not allow it')
      const afterReject = await lastRequestOf(3)
      check(`the model read that the call was refused (${afterReject.slice(0, 160)})`, afterReject.startsWith('UNTRUSTED DATA.') && afterReject.includes('The call was refused: the person did not allow it'))
      check('and the node holds no second copy', added() === 1)

      // ---- 5. a call whose arguments do not fit is never sent, and the model reads in the shape language's words why ----
      await run.reset()
      const asksBefore = node.requests.length
      await queueScripts(run, [callStep('bad-1', 'IPFS_0_2__get', { cid: 7 }, 'Reading.'), finalStep('I could not read it.')])
      cards = (await cardsOf(panel)).length
      await say(panel, 'Read with a wrong argument')
      const invalid = await newCard(panel, cards, 'done')
      check(`the task goes on and the call is shown as failed with the reason (${JSON.stringify(invalid?.steps.map((step) => step.calls))})`, invalid?.heading === 'Done in 2 steps' && invalid.steps[0]?.calls[0]?.startsWith('IPFS_0_2 get: failed') === true)
      const afterInvalid = await lastRequestOf(2)
      check(`the model read that nothing was sent, and why (${afterInvalid.slice(0, 200)})`, afterInvalid.startsWith('UNTRUSTED DATA.') && afterInvalid.includes('Nothing was sent.') && afterInvalid.includes('cid: not a string'))
      await delay(ABSENCE_SETTLE_MS)
      check('and the node was asked nothing', node.requests.length === asksBefore)

      // ---- 6. the report counts the calls by code and by how they ended, and the plans, and says nothing of what they were ----
      let counts = (await reportedCounts(app, run.chrome)).codes ?? null
      await waitFor(async () => { counts = (await reportedCounts(app, run!.chrome)).codes ?? null; return counts?.calls['IPFS_0_2']?.invalid === 1 && counts.plans.allowed === 2 }, 30_000)
      check(`the report counts the calls of IPFS_0_2 (${JSON.stringify(counts)})`, JSON.stringify(counts?.calls['IPFS_0_2']) === JSON.stringify({ ok: 2, invalid: 1, denied: 1, failed: 0, declined: 0 }))
      check('and the plans: two allowed, one not', JSON.stringify(counts?.plans) === JSON.stringify({ allowed: 2, declined: 1, failed: 0 }))
      check('with none of the other codes called', ['WEB_FETCH_0_1', 'NAMES_0_2', 'SWARM_0_4'].every((code) => Object.values(counts?.calls[code] ?? {}).every((count) => count === 0)))
      const preview = await previewOf(launched)
      check('and the report says nothing of the note, the content id, the reasons or the arguments', preview !== '' && [NOTE, noteCid, docs, WHY, 'Keep the note', 'note.txt'].every((words) => !preview.includes(words)))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await launched?.close()
    }
  })
}, TEST_TIMEOUT_MS)
