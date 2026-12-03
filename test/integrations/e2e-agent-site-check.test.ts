// The AI agent that comes with the browser looks at the site it built, in the real shell, over the scripted models of test/apps/integrations/scripted-model/
// and a fixture that stands in for the IPFS node. After a clean build the model calls check_site: the agent makes the folder's CAR in its page and the
// browser runs the pages of it in a view nobody sees, with no network, and answers what it came to. The model reads that as a short report, and a model
// that reads pictures is sent the picture too, in the next request, as an image part. Nothing is kept in the IPFS node, no tab opens, the person is asked
// nothing, and the record of the task keeps no byte of the picture.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-agent-site-check.test.ts
import { afterAll, expect, it } from 'vitest'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { confirmGone } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { findViewShowing } from '../support/smoke-helpers.mjs'
import { profileOf } from '../web3/app-update-support.js'
import { say } from './builtin-agent-support.js'
import { callStep, newCard } from './builtin-agent-codes-support.js'
import { FOLDER, builtFiles, describedSite, keptAs, lastRequestOf, launchJourney, printing, sendTask } from './builtin-agent-journey-support.js'
import type { Journey } from './builtin-agent-journey-support.js'
import { cardsOf, finalStep, startAgent } from './builtin-agent-task-support.js'
import type { Script } from './builtin-agent-task-support.js'
import { ORIGIN, modelWhen, principalOf, seam } from './model-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 6 + 600_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The call of the tool that looks at the built folder, and the words the model ends with. */
const looking = (): Script[] => [callStep('c1', 'check_site', { folder: `${FOLDER}/dist` }, 'Looking at the site running.'), finalStep('The site loads with no problem.')]

it('[app:builtin-ai-agent-checks-a-built-site-running-and-reads-what-it-shows] after a build the agent runs its site in a view nobody sees and reads a report and a picture of it, which a model that reads no pictures is told it was not shown, with nothing kept, opened, asked or recorded', async () => {
  await runPhase('builtin-ai-agent-site-check', async (record) => {
    const check = printing(record)
    let journey: Journey | undefined
    try {
      journey = await launchJourney()
      const { run, node } = journey
      const app = run.app
      await stubNativeDialogs(app)
      const panel = await startAgent(run)
      const kept = await keptAs(builtFiles())

      // ---- 1. the site is built and looked at; the first model reads no pictures, so it is told there was one ----
      const checked = await sendTask(journey, panel, [...describedSite().slice(0, 3), ...looking()], 'Make me a small site about my garden and look at it')
      const calls = checked.card?.steps.map((step) => step.calls[0] ?? '') ?? []
      check(`the task is done in five steps, the fourth of them the check, whose card line says how it came out (${JSON.stringify(calls)})`,
        checked.card?.heading === 'Done in 5 steps' && (calls[2] ?? '').startsWith(`build: done Built ${FOLDER}`) && calls[3] === 'check_site: done checked: loaded, no problems')
      const first = (await modelWhen(run, 'a', (state) => state.requests.length >= 5)).requests
      check(`the model was offered the one tool that looks at a site, and not the two calls of the code that it stands for (${JSON.stringify(first[0]?.tools)})`,
        first[0]?.tools.includes('check_site') === true && !first[0].tools.some((name) => name.startsWith('IPFS_0_2__previewInspect')))
      check('and was told to check a site after a build, read the report and the picture, fix and check again, and never to call a site working without a clean check',
        (first[0]?.instructionsFull ?? '').includes('call check_site') && (first[0]?.instructionsFull ?? '').includes('Never say that a site works unless a check of it came back clean'))
      const report = await lastRequestOf(journey, 5)
      check(`the report is handed over as data, names the folder and the page it came to, and says there was nothing to fix (${report.slice(-900)})`,
        report.startsWith('UNTRUSTED DATA.') && report.includes('Looked at garden/dist running') && report.includes('Title: Garden notes') && report.includes('Tomatoes in May, beans in June.') && report.includes('No error, no console warning or error and no failed load.'))
      check('and says what the check cannot see', report.includes('cannot click, type or scroll') && report.includes('anything that needs the network'))
      check(`a model that reads no pictures is sent none, and told one was made (${String(first[4]?.images)})`, first[4]?.images === 0 && report.includes('a picture was returned and could not be shown to this model'))

      // ---- 2. looking kept, opened and asked nothing ----
      check('nothing was kept in the IPFS node, nothing was announced, and the person was asked nothing', node.countOf('/orivon/import', 'POST') === 0 && node.countOf(`/orivon/provide/${kept.cid}`, 'POST') === 0 && await questionGone(app) && await confirmGone(app))
      check('no tab shows the site: the view it ran in was never shown', findViewShowing(app, run.chrome, `https://${kept.cid}.ipfs.orivon/`) === undefined)

      // ---- 3. a model that reads pictures is sent the picture, in the request after the check ----
      const installed = readInstalledEntries(profileOf(app)).find((entry) => entry.id === `${ORIGIN}#b`)
      const placed = await seam<{ ok: boolean }>(app, 'place', `${ORIGIN}#b`, installed?.key ?? '', 0)
      check('copy b of the scripted model, which reads pictures with its first model, is placed before copy a', placed.ok)
      await run.reset()
      await seam(app, 'call', principalOf('b'), 'queueScripts', looking())
      const before = (await cardsOf(panel)).length
      await say(panel, 'Look at it again')
      const again = await newCard(panel, before, 'done', 90_000)
      check(`the second task is done in two steps (${JSON.stringify(again?.heading)})`, again?.heading === 'Done in 2 steps')
      const second = (await modelWhen(run, 'b', (state) => state.requests.length >= 2)).requests
      check(`the request after the check carries the picture, one image part, which the model accepted (${JSON.stringify(second.map((request) => request.images))})`, second[1]?.images === 1 && second[0]?.images === 0)
      check('and its text is the same report', (second[1]?.lastFull ?? '').includes('Looked at garden/dist running, with no network.') && !(second[1]?.lastFull ?? '').includes('could not be shown'))

      // ---- 4. the report counts the call and nothing of the site; no native box opened ----
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await journey?.close()
    }
  })
}, TEST_TIMEOUT_MS)
