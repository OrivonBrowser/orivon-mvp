// What an AI agent's composed address asks when a Swarm node someone else made answers first, from the real shell: the agent that comes with the
// browser, over the scripted models, with a node page installed and put ahead of the browser's own for SWARM_0_4. A reference the model composed asks the
// person, with the address in full and the agent named as the one that comes with the browser, before the node is asked anything; Allow once reads that
// address and the node answers it; a reference the person wrote asks nothing, and so does one the node's own answer named; and the report counts the
// questions and never says an address. A web address has no such stand-in: only the browser answers WEB_FETCH_0_1, and e2e-ai-agent-reads proves it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ai-agent-reads-provider.test.ts
import { createHash } from 'node:crypto'
import { afterAll, expect, it } from 'vitest'
import { AGENT_NAME } from '../../src/packages/agent/integration/declaration.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'
import { reportedAgent } from './ai-agent-panel-support.js'
import { holdsAgentWords } from './agent-leak-words-support.js'
import { launchWithOtherNode } from './agent-reads-provider-support.js'
import type { OtherNodeRun } from './agent-reads-provider-support.js'
import { reportPreview } from './agent-reads-support.js'
import { say } from '../../src/packages/agent/e2e/builtin-agent-support.js'
import { callStep, newCard } from '../../src/packages/agent/e2e/builtin-agent-codes-support.js'
import { cardsOf, finalStep, queueScripts, startAgent } from '../../src/packages/agent/e2e/builtin-agent-task-support.js'
import { modelWhen } from './model-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 6 + 600_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Each check is also printed as it is made, so a step that throws later still leaves the verdicts before it. */
const printing = (record: (name: string, pass: boolean, detail?: string) => void) => (name: string, pass: boolean, detail?: string): void => {
  console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
  record(name, pass, detail)
}

const GET = 'SWARM_0_4__get'
const referenceOf = (words: string): string => createHash('sha256').update(words).digest('hex')

it('[app:ai-agent-composed-address-asks-whichever-provider-answers] [app:ai-agent-question-names-the-agent-by-its-site] a reference the model composed asks the person before a Swarm node someone else made is asked anything, a reference the person wrote asks once, one the node named asks nothing, and the question names the agent and the site it is served from', async () => {
  await runPhase('ai-agent-reads-provider', async (record) => {
    const check = printing(record)
    let launched: OtherNodeRun | undefined
    try {
      const listed = referenceOf('the file the person named')
      const named = referenceOf('the file the node named')
      const composed = referenceOf('the file nobody showed the agent')
      const files = {
        [`${listed}/index.html`]: `Kept here: bzz://${named}/note.txt`,
        [`${named}/note.txt`]: 'the note the node named',
        [`${composed}/note.txt`]: 'the note nobody showed'
      }
      launched = await launchWithOtherNode(files)
      const { run, nodeAsked } = launched
      const app = run.app
      await stubNativeDialogs(app)
      const panel = await startAgent(run)
      const lastRequestOf = async (number: number): Promise<string> => (await modelWhen(run, 'a', (state) => state.requests.length >= number)).requests[number - 1]?.lastFull ?? ''
      const calls = (card: Awaited<ReturnType<typeof newCard>>): string[] => card?.steps.flatMap((step) => step.calls) ?? []

      // ---- 1. a reference the model composed asks, before the node someone else made is asked; Refuse sends nothing to it ----
      await run.reset()
      await queueScripts(run, [callStep('c-1', GET, { reference: composed, path: 'note.txt' }, 'Reading the file.'), finalStep('It was not read.')])
      let cards = (await cardsOf(panel)).length
      await say(panel, 'Look at the other file')
      const asked = await waitQuestion(app)
      await asked.waitForSelector('.q:not(.arming)')
      const said = await readQuestion(asked)
      check(`the question is about Swarm, shows the reference and the path in full and names who receives it (${JSON.stringify([said.title, said.detail])})`, said.title === 'Fetch this from the Swarm network?' && said.detail === `bzz://${composed}/note.txt` && said.message.includes('the Swarm network'))
      check(`it names the agent by its name and its site, as any agent (${said.message.slice(0, 90)})`, said.message.startsWith(`${AGENT_NAME} from `) && said.message.includes('cannot tell whether you typed it') && !said.message.includes('comes with Orivon'))
      await delay(ABSENCE_SETTLE_MS)
      check('and the node someone else made is asked nothing while it is open', (await nodeAsked()).length === 0)
      await answerQuestion(app, 'Refuse')
      const refused = await newCard(panel, cards, 'done')
      check(`Refuse is the call's ordinary refusal (${JSON.stringify(calls(refused))})`, calls(refused).join() === 'SWARM_0_4 get: declined refused: the person did not allow it')
      check('and the node was asked nothing', (await nodeAsked()).length === 0)

      // ---- 2. a reference the person wrote asks once, and the node someone else made answers it; the one its answer named asks nothing ----
      await run.reset()
      await queueScripts(run, [callStep('l-1', GET, { reference: listed, path: 'index.html' }, 'Reading the list.'), callStep('l-2', GET, { reference: named, path: 'note.txt' }, 'Reading what it names.'), finalStep('Both are read.')])
      cards = (await cardsOf(panel)).length
      await say(panel, `Read bzz://${listed}/index.html and what it names`)
      const written = await waitQuestion(app)
      await written.waitForSelector('.q:not(.arming)')
      check('the reference the person wrote is asked about, in full', (await readQuestion(written)).detail === `bzz://${listed}/index.html`)
      await answerQuestion(app, 'Allow once')
      const read = await newCard(panel, cards, 'done')
      check(`both reads are done with no question (${JSON.stringify(calls(read))})`, calls(read).join('|') === 'SWARM_0_4 get: done|SWARM_0_4 get: done' && await questionGone(app))
      const answered = (await nodeAsked()).map((ask) => `${ask.fn} ${ask.reference} ${ask.path}`)
      check(`the node someone else made answered both, in order (${JSON.stringify(answered)})`, JSON.stringify(answered) === JSON.stringify([`get ${listed} index.html`, `get ${named} note.txt`]))
      check('and the model was given the note of that node', (await lastRequestOf(3)).includes('the note the node named'))

      // ---- 3. Allow once reads the reference that was composed, and the node someone else made answers it ----
      await run.reset()
      await queueScripts(run, [callStep('a-1', GET, { reference: composed, path: 'note.txt' }, 'Reading the other file.'), finalStep('It is read.')])
      cards = (await cardsOf(panel)).length
      await say(panel, 'Look at the other file again')
      const again = await waitQuestion(app)
      await again.waitForSelector('.q:not(.arming)')
      check('the same reference asks again, a no having been no more than that', (await readQuestion(again)).detail === `bzz://${composed}/note.txt`)
      await answerQuestion(app, 'Allow once')
      const allowed = await newCard(panel, cards, 'done')
      check(`the read is done (${JSON.stringify(calls(allowed))})`, calls(allowed).join() === 'SWARM_0_4 get: done')
      check('by the node someone else made, asked once for it', (await nodeAsked()).filter((ask) => ask.reference === composed).length === 1)

      // ---- 4. a reference that cannot be read as one is refused with no question, and the node someone else made is asked nothing ----
      await run.reset()
      await queueScripts(run, [callStep('m-1', GET, { reference: '', path: 'note.txt' }, 'Reading the file with no name.'), finalStep('It was refused.')])
      cards = (await cardsOf(panel)).length
      const nodeBefore = (await nodeAsked()).length
      await say(panel, 'Read the file with no name')
      const malformed = await newCard(panel, cards, 'done')
      check(`the call ends as a refusal of the browser's, not as a failure of the node or a read (${JSON.stringify(calls(malformed))})`, calls(malformed).length === 1 && calls(malformed)[0]?.startsWith('SWARM_0_4 get: declined refused') === true)
      check('with no question to the person', await questionGone(app))
      check('and the node someone else made was asked nothing', (await nodeAsked()).length === nodeBefore)

      // ---- 5. the report counts the questions by how they ended, and the calls refused unasked, and says no address ----
      let reported = await reportedAgent(app, run.chrome)
      await waitFor(async () => { reported = await reportedAgent(app, run.chrome); return reported.asks?.read.accepted['bzz'] === 2 }, 30_000)
      const counted = reported.asks?.read
      check(`the report counts three questions, two allowed and one refused, and one call refused with none (${JSON.stringify(counted)})`, JSON.stringify(counted?.accepted) === JSON.stringify({ bzz: 2 }) && JSON.stringify(counted?.declined) === JSON.stringify({ bzz: 1 }) && JSON.stringify(counted?.malformed) === JSON.stringify({ bzz: 1 }) && Object.keys(counted?.closed ?? {}).length === 0)
      const preview = await reportPreview(app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()))
      check('and says no address, no reference and no word of the files, in the agent\'s block or the whole preview', preview !== '' && !holdsAgentWords(JSON.stringify(reported)) && ![listed, named, composed, 'bzz://', 'note.txt', 'the note'].some((words) => preview.includes(words)))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await launched?.close()
    }
  })
}, TEST_TIMEOUT_MS)
