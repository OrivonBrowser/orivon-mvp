// What the person can refuse on the way to publishing a site the AI agent built, in the real shell over the scripted models and the fixtures of the
// journey spec: Not now on the plan stops every write in it, even one a model tries anyway; Reject on a call's sheet and Not now on the gate's own
// question for the announce ("Allow this?") each stop that one call and reach the model as words saying the person did not allow it, and the agent says what it could not do; so does Not now on the question for
// Swarm, which publishing a folder raises; a change
// of the name, which the ENS resolver answers unavailable, ends as a call that failed after its own sheet, with nothing signed; the tool that keeps the built folder stops at the first call the person
// refuses, outside a plan or on a sheet, and sends no more of the folder; the card, the Record and the report read each of those calls as the
// person's no ("declined"), never as done and never as a failure, and a task in which nothing else happened is not headed Done; and a group the person
// switched off in the first question leaves its tools out, so a model that asks for one anyway reaches nothing. After every refusal nothing was announced,
// uploaded or signed.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-agent-site-refusals.test.ts
import { reportedCounts } from '../../src/packages/agent/e2e/builtin-agent-support.js'
import { afterAll, expect, it } from 'vitest'
import { TITLE } from '../../src/main/standards/confirm-each-call/confirm-sheet.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { confirmGone } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { reportedAgent } from './ai-agent-panel-support.js'
import { callStep, startAgentWithout } from '../../src/packages/agent/e2e/builtin-agent-codes-support.js'
import { finalStep, startAgent } from '../../src/packages/agent/e2e/builtin-agent-task-support.js'
import {
  BEFORE_HEX, IPFS_WHY, KEEP_PLAN, NAME, NAME_WHY, SWARM_WHY, builtFiles, describedSite, keepAndPreview, PUBLISH_PLAN, keepStep, keptAs, lastRequestOf, launchJourney, peerHas, planOf, printing, publishStep, sendTask
} from '../../src/packages/agent/e2e/builtin-agent-journey-support.js'
import type { Journey, Sheet } from '../../src/packages/agent/e2e/builtin-agent-journey-support.js'
import { modelWhen } from './model-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The calls of a task's card, one to a step, as the person reads them. */
const callsOf = (card: { readonly steps: ReadonlyArray<{ readonly calls: readonly string[] }> } | undefined): string[] => card?.steps.map((step) => step.calls[0] ?? '') ?? []

function questionOf (sheet: Sheet | undefined): Extract<Sheet, { kind: 'question' }>['said'] {
  if (sheet?.kind !== 'question') throw new Error('this sheet was to be a question')
  return sheet.said
}

const titleOf = (sheet: Sheet | undefined): string => sheet === undefined ? '' : sheet.kind === 'question' ? sheet.said.title : sheet.said.headline

// provisional: a site's setRecord answers unavailable until it is settled whether a site may change a record
it('[app:builtin-ai-agent-declined-calls-read-as-the-persons-no] [app:builtin-ai-agent-publish-refusals-stop-the-call-and-the-agent-says-so] [app:builtin-ai-agent-keeps-a-built-folder-without-the-model-handling-its-bytes] Not now on the plan, Reject on a sheet, Not now on the browser\'s question for the announce or the upload each stop what they were asked about, the model reads that the person did not allow it, a change of the name is answered unavailable and read as a failed call, and nothing is announced, uploaded or signed', async () => {
  await runPhase('builtin-ai-agent-site-refusals', async (record) => {
    const check = printing(record)
    let journey: Journey | undefined
    try {
      journey = await launchJourney()
      const { run, node, swarm, chain } = journey
      const app = run.app
      await stubNativeDialogs(app)
      const panel = await startAgent(run)
      const kept = await keptAs(builtFiles())
      const provides = (): number => node.countOf(`/orivon/provide/${kept.cid}`, 'POST')
      const nothingOut = async (): Promise<boolean> => !(await peerHas(journey!, kept.cid)) && provides() === 0 && swarm.posts('/bzz').length === 0 && chain.mined.length === 0 && chain.contenthashOf(NAME) === BEFORE_HEX
      const quiet = async (): Promise<boolean> => await questionGone(app) && await confirmGone(app)

      // ---- 0. the site is built and the folder is kept here, as in the journey ----
      await sendTask(journey, panel, describedSite(), 'Make me a small site about my garden')
      await sendTask(journey, panel, keepAndPreview(kept), 'Keep the site here and let me look at it', [
        { kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }
      ])
      const imports = (): number => node.countOf('/orivon/import', 'POST')
      // The folder is imported once into the agent's own space, and the call that opens its preview makes one copy of it, in a space of its own.
      const FOLDER_AND_ITS_COPY = 2
      check('the folder is kept once, and its copy made for the preview', imports() === FOLDER_AND_ITS_COPY)

      // ---- 0b. the tool that keeps a folder, with a plan that does not cover it: the first call is put to the person as a call outside the plan, and Not now sends nothing of the folder ----
      const unplanned = await sendTask(journey, panel, [
        planOf('p0b', [{ code: 'IPFS_0_2', function: 'provide', why: IPFS_WHY }]),
        keepStep(),
        finalStep('You did not allow it, so the folder is not kept again.')
      ], 'Keep the site again, with a plan that leaves it out', [{ kind: 'question', press: 'Go ahead' }, { kind: 'question', press: 'Not now' }])
      const unplannedAsk = questionOf(unplanned.sheets[1])
      check(`the first call of the tool is put to the person as a call outside the plan, naming importBegin (${JSON.stringify([unplannedAsk.title, unplannedAsk.detail])})`,
        unplanned.sheets.length === 2 && unplannedAsk.title.endsWith('wants to do something outside its plan') && unplannedAsk.detail.includes('Keep files on this computer through IPFS (importBegin)'))
      check(`the tool is shown as declined, not kept (${JSON.stringify(callsOf(unplanned.card))})`, callsOf(unplanned.card)[1] === 'keep_site: declined not kept: refused: the person did not allow it' && unplanned.card?.state === 'done' && unplanned.card.heading === 'Nothing done after 3 steps: you said no')
      const afterUnplanned = await lastRequestOf(journey, 3)
      check(`the model read that nothing was kept because the person did not allow it (${afterUnplanned.slice(afterUnplanned.indexOf('<untrusted-tool-result')).slice(0, 200)})`, afterUnplanned.includes('Nothing was kept. The call was refused: the person did not allow it'))
      check('and no sheet is left up, no second import was made and nothing was announced, uploaded or signed', await quiet() && imports() === FOLDER_AND_ITS_COPY && await nothingOut())

      // ---- 0c. Reject on the sheet of a part of the folder: no part after it is sent and the import is not ended ----
      const partRejected = await sendTask(journey, panel, [
        planOf('p0', KEEP_PLAN),
        keepStep(),
        finalStep('You rejected a part of the folder, so it is not kept again.')
      ], 'Keep the site once more', [{ kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Reject' }])
      check(`the second sheet is for the part, and the third never came (${JSON.stringify(partRejected.sheets.map(titleOf))})`,
        partRejected.sheets.length === 3 && titleOf(partRejected.sheets[1]) === 'Call importBegin of IPFS' && titleOf(partRejected.sheets[2]) === 'Call importChunk of IPFS' && await quiet())
      check(`the tool is shown as declined, not kept (${JSON.stringify(callsOf(partRejected.card))})`, callsOf(partRejected.card)[1] === 'keep_site: declined not kept: refused: the person did not allow it' && partRejected.card?.state === 'done' && partRejected.card.heading === 'Nothing done after 3 steps: you said no')
      const afterPart = await lastRequestOf(journey, 3)
      check(`the model read that nothing was kept (${afterPart.slice(afterPart.indexOf('<untrusted-tool-result')).slice(0, 200)})`, afterPart.includes('Nothing was kept. The call was refused: the person did not allow it'))
      check('and the node holds no second folder, and nothing was announced, uploaded or signed', imports() === FOLDER_AND_ITS_COPY && await nothingOut())

      // ---- 1. Not now on the plan: no write follows; one a model tries anyway is put to the person as a call outside the plan, and Not now ends it too ----
      const planned = await sendTask(journey, panel, [
        planOf('p1', [{ code: 'IPFS_0_2', function: 'provide', why: IPFS_WHY }, { code: 'NAMES_0_2', function: 'setRecord', why: NAME_WHY }]),
        callStep('x1', 'NAMES_0_2__setRecord', { name: NAME, recordType: 'contenthash', value: `ipfs://${kept.cid}` }, 'Pointing the name anyway.'),
        finalStep('You did not allow the plan, so I published nothing and changed no name.')
      ], 'Publish it and point site.eth at it', [
        { kind: 'question', press: 'Not now' },
        { kind: 'question', press: 'Not now', meanwhile: async () => { check('nothing has been signed while the call outside the plan is put to the person', await nothingOut()) } }
      ])
      const declined = callsOf(planned.card)
      check(`the plan is shown as declined, and the call a model made anyway as declined, and the card is not headed Done (${JSON.stringify([declined, planned.card?.heading])})`,
        declined[0] === 'plan: declined the person did not allow it' && declined[1] === 'NAMES_0_2 setRecord: declined refused: the person did not allow it' && planned.card?.state === 'done' &&
        planned.card.heading === 'Nothing done after 3 steps: you said no')
      const outside = questionOf(planned.sheets[1])
      check(`the second question says the call is not in the plan, offers Not now first, and names the step (${JSON.stringify([outside.title, outside.message])})`,
        outside.title.endsWith('wants to do something outside its plan') && outside.buttons.join() === 'Not now,Go ahead' && outside.message.includes('This call is not in the plan you accepted') && outside.detail.includes('Change where your names point (setRecord)'))
      const afterPlan = await lastRequestOf(journey, 2)
      check(`the model read that the person did not allow the plan (${afterPlan.slice(0, 160)})`, afterPlan.startsWith('UNTRUSTED DATA.') && afterPlan.includes('The person did not allow this plan'))
      const afterTry = await lastRequestOf(journey, 3)
      check(`and that the call it made after it was refused (${afterTry.slice(afterTry.indexOf('<untrusted-tool-result')).slice(0, 300)})`, afterTry.includes('The call was refused: the person did not allow it'))
      check('no sheet is left up, the agent said what it could not do, and nothing was announced, uploaded or signed', await quiet() && (planned.card?.steps.at(-1)?.text ?? '').startsWith('You did not allow the plan') && await nothingOut())

      // ---- 2. Reject on the sheet of the announce: that call is not made ----
      const rejected = await sendTask(journey, panel, [
        planOf('p2', [{ code: 'IPFS_0_2', function: 'provide', why: IPFS_WHY }]),
        callStep('i1', 'IPFS_0_2__provide', { cid: kept.cid }, 'Announcing it.'),
        finalStep('You rejected the announce, so the site is not published.')
      ], 'Publish it', [{ kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Reject' }])
      check(`the allowed plan is shown as done and the call refused on its sheet as declined, and the card is not headed Done (${JSON.stringify([callsOf(rejected.card), rejected.card?.heading])})`,
        callsOf(rejected.card)[0] === 'plan: done the person allowed it' && callsOf(rejected.card)[1] === 'IPFS_0_2 provide: declined refused: the person did not allow it' && rejected.card?.heading === 'Nothing done after 3 steps: you said no')
      const afterReject = await lastRequestOf(journey, 3)
      check(`the model read that the call was refused (${afterReject.slice(afterReject.indexOf('<untrusted-tool-result')).slice(0, 200)})`, afterReject.includes('The call was refused: the person did not allow it'))
      check('and the browser asked nothing more, and nothing was announced, uploaded or signed', await quiet() && await nothingOut())

      // ---- 3. Not now on the gate's own question for the announce ----
      const notAnnounced = await sendTask(journey, panel, [
        planOf('p3', [{ code: 'IPFS_0_2', function: 'provide', why: IPFS_WHY }]),
        callStep('i1', 'IPFS_0_2__provide', { cid: kept.cid }, 'Announcing it.'),
        finalStep('You said not now to publishing, so the site is not published.')
      ], 'Publish it', [{ kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'question', press: 'Not now' }])
      check(`the gate's question came after the sheet (${titleOf(notAnnounced.sheets[2])}), and the agent said what it could not do`,
        titleOf(notAnnounced.sheets[2]) === TITLE && notAnnounced.card?.state === 'done' && (notAnnounced.card.steps.at(-1)?.text ?? '').startsWith('You said not now'))
      check(`the call the gate's question was put for is shown as declined, not done, and the card is not headed Done (${JSON.stringify([callsOf(notAnnounced.card), notAnnounced.card?.heading])})`,
        callsOf(notAnnounced.card)[1] === 'IPFS_0_2 provide: declined refused: the person did not allow it' && notAnnounced.card?.heading === 'Nothing done after 3 steps: you said no')
      const afterNotNow = await lastRequestOf(journey, 3)
      check(`the model read that the person declined (${afterNotNow.slice(afterNotNow.indexOf('<untrusted-tool-result')).slice(0, 240)})`, afterNotNow.startsWith('UNTRUSTED DATA.') && afterNotNow.includes('{"verdict":"declined"}'))
      check('and nothing was announced, uploaded or signed', await quiet() && await nothingOut())

      // ---- 4. Not now on the browser's own question for Swarm ----
      const notUploaded = await sendTask(journey, panel, [
        planOf('p4', PUBLISH_PLAN),
        publishStep(),
        finalStep('You said not now to Swarm, so nothing was uploaded.')
      ], 'Upload it to Swarm', [{ kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'question', press: 'Not now' }])
      const afterSwarm = await lastRequestOf(journey, 3)
      check(`the question for Swarm came after the sheets (${titleOf(notUploaded.sheets[4])}), the model read that the person declined, and the agent said what it could not do (${afterSwarm.slice(afterSwarm.indexOf('<untrusted-tool-result')).slice(0, 200)})`,
        titleOf(notUploaded.sheets[4]) === 'Allow this?' && afterSwarm.includes('{"verdict":"declined"}') && (notUploaded.card?.steps.at(-1)?.text ?? '').startsWith('You said not now'))
      check(`and the upload is shown as declined, not done (${JSON.stringify([callsOf(notUploaded.card), notUploaded.card?.heading])})`,
        callsOf(notUploaded.card)[1] === 'publish_folder: declined refused: the person did not allow it' && notUploaded.card?.heading === 'Nothing done after 3 steps: you said no')
      check('and nothing was announced, uploaded or signed', await quiet() && await nothingOut())

      // ---- 5. the change of the name: its own sheet and none of the wallet, then the call fails and the model reads that nothing could answer it ----
      const notNamed = await sendTask(journey, panel, [
        planOf('p5', [{ code: 'NAMES_0_2', function: 'setRecord', why: NAME_WHY }]),
        callStep('x1', 'NAMES_0_2__setRecord', { name: NAME, recordType: 'contenthash', value: `ipfs://${kept.cid}` }, 'Pointing the name.'),
        finalStep('The name could not be changed from here, so it still points where it did.')
      ], 'Point site.eth at it', [{ kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }])
      const afterName = await lastRequestOf(journey, 3)
      check(`the plan and the sheet of the call are all that was asked, the model read that nothing could answer the call, and the agent said what it could not do (${afterName.slice(afterName.indexOf('<untrusted-tool-result')).slice(0, 200)})`,
        notNamed.sheets.length === 2 && titleOf(notNamed.sheets[1]) === 'Call setRecord of Names' && afterName.includes('The call failed: nothing could answer it just now') && (notNamed.card?.steps.at(-1)?.text ?? '').startsWith('The name could not be changed'))
      check(`and the change of the name is shown as failed, not done and not declined (${JSON.stringify([callsOf(notNamed.card), notNamed.card?.heading])})`,
        callsOf(notNamed.card)[1]?.startsWith('NAMES_0_2 setRecord: failed') === true && notNamed.card?.state === 'done' && notNamed.card.heading === 'Done in 3 steps')
      check('and nothing was announced, uploaded or signed, and the name still points where it did', await quiet() && await nothingOut())

      // ---- 6. the report counts the refusals by how the calls ended, and says nothing of what they were ----
      const counted = (await reportedCounts(app, run.chrome))
      check(`the report counts the plans the person allowed and the one they did not, the calls they rejected or refused outside a plan as refused (the announce, and the first and the part of a folder the tool tried to keep), the calls they said no to at the browser's question as declined, the change of the name as failed, none of them as ok (${JSON.stringify([counted?.codes?.plans, counted?.codes?.calls['IPFS_0_2'], counted?.codes?.calls['SWARM_0_4'], counted?.codes?.calls['NAMES_0_2']])})`,
        JSON.stringify(counted?.codes?.plans) === JSON.stringify({ allowed: 7, declined: 1, failed: 0 }) && JSON.stringify(counted?.codes?.calls['IPFS_0_2']) === JSON.stringify({ ok: 5, invalid: 0, denied: 3, failed: 0, declined: 1 }) &&
        JSON.stringify(counted?.codes?.calls['SWARM_0_4']) === JSON.stringify({ ok: 2, invalid: 0, denied: 0, failed: 0, declined: 1 }) && JSON.stringify(counted?.codes?.calls['NAMES_0_2']) === JSON.stringify({ ok: 0, invalid: 0, denied: 1, failed: 1, declined: 0 }))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await journey?.close()
    }

    // ---- 7. a group switched off in the first question leaves its tools out ----
    let narrow: Journey | undefined
    try {
      narrow = await launchJourney()
      const { run, swarm, chain } = narrow
      await stubNativeDialogs(run.app)
      const kept = await keptAs(builtFiles())
      const { panel } = await startAgentWithout(run, ['Change where your names point', 'Publish files to Swarm'])
      const tried = await sendTask(narrow, panel, [
        publishStep(),
        callStep('x1', 'NAMES_0_2__setRecord', { name: NAME, recordType: 'contenthash', value: `ipfs://${kept.cid}` }, 'Pointing the name.'),
        finalStep('I have no tool for Swarm or for your name, so I did neither.')
      ], 'Upload it to Swarm and point site.eth at it')
      const offered = (await modelWhen(run, 'a', (state) => state.requests.length >= 1)).requests[0]?.tools ?? []
      check(`the model was offered the tools of the groups left on and none of the two switched off (${JSON.stringify(offered)})`,
        ['IPFS_0_2__provide', 'SWARM_0_4__get', 'NAMES_0_2__resolve', 'plan'].every((tool) => offered.includes(tool)) && !offered.includes('publish_folder') && !offered.includes('SWARM_0_4__upload') && !offered.includes('NAMES_0_2__setRecord'))
      const triedCalls = callsOf(tried.card)
      check(`a call to a tool it was not offered is shown as failed and reaches nothing (${JSON.stringify(triedCalls)})`,
        triedCalls[0]?.startsWith('publish_folder: failed') === true && triedCalls[1]?.startsWith('NAMES_0_2 setRecord: failed') === true && tried.card?.state === 'done')
      check('and nothing was uploaded or signed, and no sheet came up', swarm.posts('/bzz').length === 0 && chain.mined.length === 0 && await questionGone(run.app) && await confirmGone(run.app))
    } finally {
      await narrow?.close()
    }
  })
}, TEST_TIMEOUT_MS)
