// The AI agent that comes with the browser finds a bug in the site it built by looking at the site running, fixes it and looks again, in the real shell, over the
// scripted models of test/apps/integrations/scripted-model/ and a fixture that stands in for the IPFS node. The page of the site calls a function that is not there.
// The model builds the site and calls check_site: the report its next request carries names the error and the line, shows the words the page was left with, and a
// model that reads pictures is sent the picture too. The model edits the file, builds again and calls check_site again: the second report is clean, shows what the
// script wrote, and the task ends. Through all of it nothing is kept in the IPFS node or announced, no tab opens, and the person is asked nothing.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-agent-site-fix.test.ts
import { afterAll, expect, it } from 'vitest'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { confirmGone } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { findViewShowing, tabIds } from '../support/smoke-helpers.mjs'
import { profileOf } from '../web3/app-update-support.js'
import { say } from './builtin-agent-support.js'
import { callStep, newCard } from './builtin-agent-codes-support.js'
import { FOLDER, STYLE, keptAs, launchJourney, printing } from './builtin-agent-journey-support.js'
import type { Journey } from './builtin-agent-journey-support.js'
import { cardsOf, finalStep, startAgent } from './builtin-agent-task-support.js'
import type { Script } from './builtin-agent-task-support.js'
import { ORIGIN, modelWhen, principalOf, seam } from './model-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 6 + 600_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const PAGE = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Planting calendar</title><link rel="stylesheet" href="style.css"></head><body><h1>Planting calendar</h1><p id="note">Loading the calendar.</p><script src="app.js"></script></body></html>\n'
/** The script asks for `plantingNote`, which is not defined: the function that is there is `plantingNotes`. */
const BUGGY = 'function plantingNotes () { return \'Tomatoes in May, beans in June.\' }\ndocument.getElementById(\'note\').textContent = plantingNote()\n'
const FIXED = BUGGY.replace('= plantingNote()', '= plantingNotes()')
const WORDS = 'Tomatoes in May, beans in June.'

const step = (id: string, name: string, args: Record<string, unknown>, text: string): Script => callStep(id, name, args, text)

/** Builds the site with the bug, looks at it, edits the file the report points at, builds and looks again, and says what it found. */
const fixing = (): Script[] => [
  step('n1', 'new_site', { template: 'static', folder: FOLDER }, 'Starting the site.'),
  step('w1', 'write_file', { path: `${FOLDER}/index.html`, content: PAGE }, 'Writing the page.'),
  step('w2', 'write_file', { path: `${FOLDER}/app.js`, content: BUGGY }, 'Writing the script.'),
  step('b1', 'build', { folder: FOLDER }, 'Building it.'),
  step('c1', 'check_site', { folder: `${FOLDER}/dist` }, 'Looking at the site running.'),
  step('e1', 'edit_file', { path: `${FOLDER}/app.js`, old_text: '= plantingNote()', new_text: '= plantingNotes()' }, 'The script calls a function that is not there. Fixing the name.'),
  step('b2', 'build', { folder: FOLDER }, 'Building it again.'),
  step('c2', 'check_site', { folder: `${FOLDER}/dist` }, 'Looking at it again.'),
  finalStep('The site is built and its check came back clean. The check cannot click or type, so only the page as it loads was looked at.')
]

it('[app:builtin-ai-agent-fixes-what-its-site-check-found] the agent builds a site with a script that throws, reads the error and the picture in the report of its check, fixes the file, builds and checks again, and ends on a clean check, with nothing kept, opened, asked or announced', async () => {
  await runPhase('builtin-ai-agent-site-fix', async (record) => {
    const check = printing(record)
    let journey: Journey | undefined
    try {
      journey = await launchJourney()
      const { run, node } = journey
      const app = run.app
      await stubNativeDialogs(app)
      const panel = await startAgent(run)
      const buggy = await keptAs({ 'index.html': PAGE, 'style.css': STYLE, 'app.js': BUGGY })
      const fixed = await keptAs({ 'index.html': PAGE, 'style.css': STYLE, 'app.js': FIXED })
      const tabs = await tabIds(run.chrome)

      // ---- 1. copy b of the scripted model, which reads pictures with its first model, answers first, so the pictures of the checks reach it ----
      const installed = readInstalledEntries(profileOf(app)).find((entry) => entry.id === `${ORIGIN}#b`)
      const placed = await seam<{ ok: boolean }>(app, 'place', `${ORIGIN}#b`, installed?.key ?? '', 0)
      check('copy b of the scripted model is placed before copy a', placed.ok)
      await run.reset()
      await seam(app, 'call', principalOf('b'), 'queueScripts', fixing())
      const before = (await cardsOf(panel)).length
      await say(panel, 'Make me a small planting calendar site and make sure it works')
      const card = await newCard(panel, before, 'done', 150_000)
      const calls = card?.steps.map((each) => each.calls[0] ?? '') ?? []

      // ---- 2. the task card says how each check came out ----
      check(`the task is done in nine steps: two builds, an edit between them and a check after each (${JSON.stringify(calls)})`,
        card?.heading === 'Done in 9 steps' && (calls[3] ?? '').startsWith(`build: done Built ${FOLDER}`) && (calls[5] ?? '').startsWith('edit_file: done') && (calls[6] ?? '').startsWith(`build: done Built ${FOLDER}`))
      check('the first check is on the card as one error, the second as no problems', calls[4] === 'check_site: done checked: loaded, 1 error' && calls[7] === 'check_site: done checked: loaded, no problems')

      // ---- 3. the model was told to check, and read the error and the picture of the first check in the request that followed it ----
      const requests = (await modelWhen(run, 'b', (state) => state.requests.length >= 9)).requests
      const instructions = requests[0]?.instructionsFull ?? ''
      check('the first request offers the tool that looks at a site and tells the model to check after a build, read the report and the picture, fix and check again, and never say a site works without a clean check',
        requests[0]?.tools.includes('check_site') === true && instructions.includes('call check_site') && instructions.includes('check again until the check is clean') && instructions.includes('Never say that a site works unless a check of it came back clean'))
      const first = requests[5]?.lastFull ?? ''
      check(`the request after the first check carries a report that names the error, its file and line, and the words the page was left with (${first.slice(0, 700)})`,
        first.startsWith('UNTRUSTED DATA.') && first.includes(`Looked at ${FOLDER}/dist running`) && first.includes('Title: Planting calendar') && first.includes('Errors the page threw (1):') &&
        first.includes('plantingNote is not defined') && first.includes('(/app.js:2)') && first.includes('Loading the calendar.') && !first.includes(WORDS) && !first.includes('No error, no console warning'))
      check('and says what the check cannot see', first.includes('cannot click, type or scroll') && first.includes('anything that needs the network'))
      check(`and the model that reads pictures was sent the picture with it, one image part, where no request before the check had one (${JSON.stringify(requests.map((request) => request.images))})`,
        requests[5]?.images === 1 && requests.slice(0, 5).every((request) => request.images === 0) && !first.includes('could not be shown'))

      // ---- 4. the edit and the second build reached the model, and its check came back clean, with the picture of the page as it is now ----
      check('the request after the edit says the file was edited, and the one after the second build that it built', (requests[6]?.lastFull ?? '').includes(`Edited ${FOLDER}/app.js`) && (requests[7]?.lastFull ?? '').includes(`Built ${FOLDER}`))
      const second = requests[8]?.lastFull ?? ''
      check(`the request after the second check carries a clean report that shows what the script wrote (${second.slice(0, 700)})`,
        second.startsWith('UNTRUSTED DATA.') && second.includes('Title: Planting calendar') && second.includes('No error, no console warning or error and no failed load.') && second.includes(WORDS) &&
        !second.includes('Errors the page threw') && !second.includes('Loading the calendar.'))
      check('and carries the picture of this check, beside the first, which no cut has cleared', requests[8]?.images === 2)

      // ---- 5. looking kept, opened, announced and asked nothing, twice ----
      const wrote = (path: string): number => node.countOf(path, 'POST')
      check('nothing was kept in the IPFS node or announced by either check',
        wrote('/orivon/add') === 0 && wrote('/orivon/import') === 0 && wrote('/orivon/pins') === 0 && wrote(`/orivon/provide/${buggy.cid}`) === 0 && wrote(`/orivon/provide/${fixed.cid}`) === 0)
      check('no tab opened and no view shows either folder: the view the checks ran in was never shown',
        (await tabIds(run.chrome)).join() === tabs.join() && findViewShowing(app, run.chrome, `https://${buggy.cid}.ipfs.orivon/`) === undefined && findViewShowing(app, run.chrome, `https://${fixed.cid}.ipfs.orivon/`) === undefined)
      check('the person was asked nothing and no native message box was opened', await questionGone(app) && await confirmGone(app) && (await noNativeDialogs(app)).length === 0)
    } finally {
      await journey?.close()
    }
  })
}, TEST_TIMEOUT_MS)
