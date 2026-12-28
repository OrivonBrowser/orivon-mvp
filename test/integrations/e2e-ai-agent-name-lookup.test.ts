// The AI agent that comes with the browser looks up a name from the chain alone. The name is the model's choice, so a name the chain answers
// through a gateway its resolver names would send that server whatever the model put in it. Over the scripted models and an Ethereum node a person
// installed and put first, whose page records every call and every gateway it fetches from:
//   - the person is asked before a name is looked up, with the name in full, and is not asked in Auto;
//   - a name whose records are onchain is answered, with the node told to follow nothing;
//   - a name whose records sit behind an offchain lookup is unavailable to the agent, and the gateway sees no request;
//   - the bug report counts the lookups by how they ended and never says which name;
//   - a site's lookup of the same name, in the same browser, still follows the gateway.
// The node is the first of the person's order, so a name the browser reads for its own work while the spec runs (a pre-installed site it tries again some seconds after the first pass) is read
// through it too, and follows what its resolver names: the node's calls counted here are the two names' (`NodeState`), and the report's endings counted here are the two the agent's lookups end as.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ai-agent-name-lookup.test.ts
import { CID } from 'multiformats/cid'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { answerAndRead, noNativeDialogs, stubNativeDialogs, questionGone } from '../support/question-support.js'
import { tracing } from '../web3/reask-support.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../src/protocols/resolution/offchain-words.js'
import { OFFCHAIN, OFFCHAIN_LABEL, ONCHAIN, launchWithEthereumNode, reportedLookups } from './agent-name-lookup-support.js'
import type { LookupRun } from './agent-name-lookup-support.js'
import { AGENT_PRINCIPAL, say } from '../../src/packages/agent/e2e/builtin-agent-support.js'
import { callStep, newCard } from '../../src/packages/agent/e2e/builtin-agent-codes-support.js'
import { cardsOf, finalStep, queueScripts, startAgent } from '../../src/packages/agent/e2e/builtin-agent-task-support.js'
import { hosting } from './ai-agent-floors-support.js'
import { openSite, runCode } from './code-support.js'
import { modelWhen } from './model-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 4 + 400_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:builtin-ai-agent-name-lookup-follows-no-offchain-gateway] [app:builtin-ai-agent-name-lookups-reach-the-report-as-counts] the agent looks up a name from the chain alone: an onchain name is answered, an offchain one is unavailable and its gateway sees no request, a lookup by a site still follows it, and the report counts them and never says the name', async () => {
  await runPhase('ai-agent-name-lookup', async (record) => {
    const check = tracing(record)
    let launched: LookupRun | undefined
    let site: Awaited<ReturnType<typeof openSite>>['site'] | undefined
    try {
      launched = await launchWithEthereumNode()
      const { run, root } = launched
      const app = run.app
      await stubNativeDialogs(app)
      const panel = await startAgent(run)
      const lastRequestOf = async (number: number): Promise<string> => (await modelWhen(run, 'a', (state) => state.requests.length >= number)).requests[number - 1]?.lastFull ?? ''
      const asked = (await launched.nodeState())
      check(`the node is asked nothing of either name before the agent looks a name up (${String(asked.others.length)} calls for other names, the browser's own)`, asked.calls.length === 0 && asked.gateway.length === 0)

      // ---- 1. a name whose records are onchain: answered, with the node told to follow nothing ----
      await launched.reset()
      await queueScripts(run, [callStep('lookup-1', 'NAMES_0_2__resolve', { name: ONCHAIN }, 'Looking the name up.'), finalStep('The name points at a folder.')])
      let cards = (await cardsOf(panel)).length
      await say(panel, 'Where does the first name point?')
      const question = await answerAndRead(app, 'Allow once')
      check(`the person is asked first, with the name alone and in full (${JSON.stringify(question)})`, question.title === 'Look up this name?' && question.detail === ONCHAIN && question.message.includes('sends all of it, in full below, to your name resolver'))
      const answered = await newCard(panel, cards, 'done')
      check(`the task is done in two steps with the lookup shown as the code, the function and how it ended (${JSON.stringify(answered?.steps.map((step) => step.calls))})`, answered?.heading === 'Done in 2 steps' && answered.steps[0]?.calls[0]?.startsWith('NAMES_0_2 resolve: done') === true)
      check('and nothing else asked of the person', await questionGone(app))
      const afterAnswer = await lastRequestOf(2)
      const folder = CID.parse(root).toV1().toString()
      check(`the model read where the name points, inside the words that say it is data (${afterAnswer.slice(0, 160)})`, afterAnswer.startsWith('UNTRUSTED DATA.') && afterAnswer.includes('"lookup-1" to the tool "NAMES_0_2__resolve"') && afterAnswer.includes(folder))
      const afterOnchain = await launched.nodeState()
      check(`the node was asked once, told to follow nothing, and fetched from no gateway (${JSON.stringify(afterOnchain.calls.map((call) => call.ccipRead))})`, afterOnchain.calls.length === 1 && afterOnchain.calls.every((call) => !call.ccipRead) && afterOnchain.gateway.length === 0)

      // ---- 2. a name answered through a gateway: unavailable, said so to the model, and the gateway sees no request ----
      await launched.reset()
      await queueScripts(run, [callStep('lookup-2', 'NAMES_0_2__resolve', { name: OFFCHAIN }, 'Looking the other name up.'), finalStep('I could not look it up.')])
      cards = (await cardsOf(panel)).length
      check('the person puts the agent in Auto', (await hosting<{ ok: boolean, mode: string }>(app, 'setAgentMode', AGENT_PRINCIPAL, 'auto')).mode === 'auto')
      await say(panel, 'Where does the second name point?')
      const refused = await newCard(panel, cards, 'done')
      check('in Auto the name is looked up with no question', await questionGone(app))
      check(`the task goes on and the lookup is shown as failed (${JSON.stringify(refused?.steps.map((step) => step.calls))})`, refused?.heading === 'Done in 2 steps' && refused.steps[0]?.calls[0]?.startsWith('NAMES_0_2 resolve: failed') === true)
      const afterRefusal = await lastRequestOf(2)
      check(`the model read that the call failed, as it does for any name nothing answers (${afterRefusal.slice(0, 220)})`, afterRefusal.startsWith('UNTRUSTED DATA.') && afterRefusal.includes('"lookup-2" to the tool "NAMES_0_2__resolve"') && afterRefusal.includes('The call failed'))
      check('and nothing of the name, the folder or the gateway', ![OFFCHAIN_LABEL, folder, 'gateway.offchain.example'].some((words) => afterRefusal.includes(words)))
      const afterOffchain = await launched.nodeState()
      // The resolver reads the records of a name it finds off the chain in calls of their own, so the node is asked more than once; what holds is that none of them is told to follow.
      check(`the node was asked again, and every call told to follow nothing (${JSON.stringify(afterOffchain.calls.map((call) => call.ccipRead))})`, afterOffchain.calls.length > afterOnchain.calls.length && afterOffchain.calls.every((call) => !call.ccipRead))
      check(`and the gateway of the name's resolver saw no request (${JSON.stringify(afterOffchain.gateway)})`, afterOffchain.gateway.length === 0)

      // ---- 3. the report counts the lookups by how they ended and says nothing of the names ----
      const { lookups, preview } = await reportedLookups(app, run.chrome)
      // The router counts every lookup that is not a background read, so one the browser made for itself and nothing could answer (the pre-installed site tried again) ends as failed: the agent's two end
      // as answered and as refused for being offchain, which no lookup of the browser's own ends as, since the node answers no other name and none of them is told to follow nothing.
      check(`the report counts one lookup answered and one refused for being offchain (${JSON.stringify(lookups)})`, lookups.answered === 1 && lookups.refusedOffchain === 1)
      check('and says nothing of either name, the folder or the gateway', preview !== '' && [ONCHAIN, OFFCHAIN, OFFCHAIN_LABEL, folder, 'gateway.offchain.example'].every((words) => !preview.includes(words)))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)

      // ---- 4. a site's lookup of the same name follows the gateway: the refusal is the agent's, not the fixture's ----
      const opened = await openSite(app, run.chrome, 'name-lookup-site', [{ code: 'NAMES_0_2', groups: ['resolve'] }])
      site = opened.site
      const looked = await runCode(opened.site, opened.view, 'NAMES_0_2', [{ fn: 'resolve', args: [OFFCHAIN] }], { groups: ['resolve'] })
      check(`the site is answered (${JSON.stringify(looked.steps)})`, looked.steps[0]?.ok === true)
      const afterSite = await launched.nodeState()
      check(`and the node was told to follow, and fetched from the gateway (${String(afterSite.gateway.length)} lookups)`, afterSite.calls.some((call) => call.ccipRead) && afterSite.gateway.length > 0)
      check(`while the agent's lookups were all told to follow nothing (${String(afterOffchain.calls.length)} of them)`, afterOffchain.calls.every((call) => !call.ccipRead))
      check('and the words the agent was refused with are not a word of the site\'s answer', !JSON.stringify(looked.steps).includes(OFFCHAIN_NOT_FOLLOWED))
    } finally {
      await site?.close()
      await launched?.close()
    }
  })
}, TEST_TIMEOUT_MS)
