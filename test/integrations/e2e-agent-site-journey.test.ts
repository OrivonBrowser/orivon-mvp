// A site described to the AI agent that comes with the browser goes out under the person's name, in the real shell, over the scripted models of
// test/apps/integrations/scripted-model/ and fixtures that stand in for the IPFS node and a peer behind its relay, the Swarm node, and the chain
// that holds the person's name. The person describes a site; the agent starts it from a template, writes its page and builds it; keeps the built folder
// on this computer, announced to no one, and asks for its preview, which the IPFS integration answers with the address of a copy of the folder that the person opens and looks at; then declares a plan the person accepts, and every
// write in it is its own sheet with the browser's facts: the announce (and the question every call the IPFS standard marks raises, "Allow this?", built
// from the standard's own words), the Swarm upload of the folder by the agent's own tool, with the browser's question for Swarm; the change of the name is its own sheet
// too, then answered unavailable, since the ENS resolver only reads names. The files the preview shows are the files of the content id that is announced, worked out here
// from the files the build leaves, and nothing was announced or uploaded before the person pressed, and nothing was signed.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-agent-site-journey.test.ts
import { reportedCounts } from '../../src/packages/agent/e2e/builtin-agent-support.js'
import { readFileSync } from 'node:fs'
import { afterAll, expect, it } from 'vitest'
import { AGENT_NAME } from '../../src/packages/agent/integration/declaration.js'
import { keptSpaceOf } from '../../src/packages/ipfs/integration/kept-address.js'
import { buildDag } from '../../src/packages/ipfs/library/tests/dag.test-helpers.js'
import { TITLE, shortAddress } from '../../src/main/standards/confirm-each-call/confirm-sheet.js'
import { runCommand } from '../support/auth-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { confirmGone } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { activeTabInfo, findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { reportedAgent } from './ai-agent-panel-support.js'
import { startAgent } from '../../src/packages/agent/e2e/builtin-agent-task-support.js'
import {
  BEFORE_HEX, FOLDER, IPFS_WHY, NAME, NAME_WHY, STORE_WHY, SWARM_WHY, builtFiles, describedSite, keepAndPreview, keptAs, lastRequestOf, launchJourney, peerHas,
  printing, publishSteps, reportPreview, sendTask, PAGE
} from '../../src/packages/agent/e2e/builtin-agent-journey-support.js'
import type { Journey, Sheet } from '../../src/packages/agent/e2e/builtin-agent-journey-support.js'
import { filesOfTar, BATCH } from './swarm-publish-support.js'

/** What the gate asks, from the IPFS standard's own words: the question is made of them and the browser's, never the agent's. */
const IPFS = JSON.parse(readFileSync(new URL('../../src/standards/official/ipfs-0-2.json', import.meta.url), 'utf8')) as { title: string, groups: Record<'publish', { words: string, learns: string, privacy: string }> }

/** The Swarm standard's own words, which the question for the upload is made of. */
const SWARM = JSON.parse(readFileSync(new URL('../../src/standards/official/swarm-0-4.json', import.meta.url), 'utf8')) as typeof IPFS

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The sheet as a question: its fields, or a failure that says it was something else. */
function questionOf (sheet: Sheet | undefined): Extract<Sheet, { kind: 'question' }>['said'] {
  if (sheet?.kind !== 'question') throw new Error('this sheet was to be a question')
  return sheet.said
}

/** The reason the agent gave, as the sheet showed it when it was up. */
const reasonOf = (sheet: Sheet | undefined): string => sheet?.kind === 'confirm' ? sheet.reason : ''

function confirmOf (sheet: Sheet | undefined): Extract<Sheet, { kind: 'confirm' }>['said'] {
  if (sheet?.kind !== 'confirm') throw new Error('this sheet was to be a confirmation')
  return sheet.said
}

// provisional: a site's setRecord answers unavailable until it is settled whether a site may change a record
it('[app:builtin-ai-agent-publishes-a-described-site-as-one-content-id] [app:builtin-ai-agent-keeps-a-built-folder-without-the-model-handling-its-bytes] a site the person describes is built, kept unannounced and previewed, then announced to IPFS after the plan, its own sheet and the gate\'s question, the folder uploaded to Swarm after the browser\'s question, and the name asked to be set, which the ENS resolver answers unavailable, and what was previewed and announced is one content id', async () => {
  await runPhase('builtin-ai-agent-site-journey', async (record) => {
    const check = printing(record)
    let journey: Journey | undefined
    try {
      journey = await launchJourney()
      const { run, node, swarm, chain } = journey
      const app = run.app
      await stubNativeDialogs(app)
      const panel = await startAgent(run)
      const files = builtFiles()
      const kept = await keptAs(files)
      const bytes = Object.values(files).reduce((sum, text) => sum + Buffer.byteLength(text), 0)
      const provides = (): number => node.countOf(`/orivon/provide/${kept.cid}`, 'POST')

      // ---- 1. the person describes a site: the agent starts it from a template, writes its page and builds it, and asks the person nothing ----
      const built = await sendTask(journey, panel, describedSite(), 'Make me a small site about my garden')
      const calls = built.card?.steps.map((step) => step.calls[0] ?? '') ?? []
      check(`the task is done in five steps: a static site started, its page written, built, and the built page read (${JSON.stringify(calls)})`,
        built.card?.heading === 'Done in 5 steps' && (calls[0] ?? '').startsWith(`new_site: done Created a static page in ${FOLDER}`) && (calls[1] ?? '').startsWith(`write_file: done Replaced ${FOLDER}/index.html`) &&
        (calls[2] ?? '').startsWith(`build: done Built ${FOLDER}: 2 files, ${String(bytes)} bytes, in ${FOLDER}/dist: dist/index.html, dist/style.css`) && (calls[3] ?? '').startsWith(`read_file: done ${FOLDER}/dist/index.html`))
      const readBack = await lastRequestOf(journey, 5)
      check('and the model read the built page back as data: the page the build left in dist is the one it wrote', readBack.startsWith('UNTRUSTED DATA.') && readBack.includes('Tomatoes in May, beans in June.') && readBack.includes(PAGE.slice(0, 80)))
      check('nothing was asked of the person, kept in the IPFS node or announced', await questionGone(app) && await confirmGone(app) && node.countOf('/orivon/import', 'POST') === 0 && provides() === 0)

      // ---- 2. the plan to keep the folder, then the agent's own tool keeps it, each of its calls on its own sheet; the preview opens and the person looks ----
      const keeping = await sendTask(journey, panel, keepAndPreview(kept), 'Keep the site here and let me look at it', [
        { kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }
      ])
      const [storePlan, begin, chunk, end] = keeping.sheets
      const plan1 = questionOf(storePlan)
      check(`the first plan is a card that names the agent, lists the three steps in the group's own words and says all three ask each time (${JSON.stringify([plan1.title, plan1.facts])})`,
        plan1.title === `${AGENT_NAME} plans these steps` && plan1.buttons.join() === 'Not now,Go ahead' && plan1.facts.join(' ').includes('Steps: 3, and all of them ask you each time') &&
        ['importBegin', 'importChunk', 'importEnd'].every((fn) => plan1.detail.includes(`Keep files on this computer through IPFS (${fn}), asks you each time`)) && plan1.detail.includes(`The agent says: "${STORE_WHY}"`))
      check(`each call is a sheet that names the agent as the asker, shows the browser's facts, and shows the agent's reason apart (${JSON.stringify([begin, chunk, end].map((sheet) => confirmOf(sheet).headline))})`,
        [begin, chunk, end].every((sheet) => confirmOf(sheet).asker.includes(`AI agent: ${AGENT_NAME}`)) && confirmOf(begin).headline === 'Call importBegin of IPFS' && confirmOf(chunk).headline === 'Call importChunk of IPFS' &&
        confirmOf(end).headline === 'Call importEnd of IPFS' && confirmOf(begin).payloadRows.join(' ').includes(`totalBytes: ${String(kept.car.length)}`) && confirmOf(chunk).payloadRows.join(' ').includes(`bytes: ${String(kept.car.length)} bytes`) &&
        [begin, chunk, end].every((sheet) => reasonOf(sheet) === STORE_WHY))
      const keptCalls = keeping.card?.steps.map((step) => step.calls[0] ?? '') ?? []
      check(`the task is done in four steps: the plan allowed, one call of the agent's own tool that keeps the folder, and the preview (${JSON.stringify([keeping.card?.heading, keptCalls])})`,
        keeping.card?.heading === 'Done in 4 steps' && keptCalls.join('|') === `plan: done the person allowed it|keep_site: done kept 2 files, ${String(bytes)} bytes|IPFS_0_2 previewOpen: done|`)
      const importedAs = await lastRequestOf(journey, 3)
      check(`the node kept one folder, and a copy of it for the preview, and the tool told the model its content id, its files and its bytes, which is the content id the tests' own DAG builder works out from the files the build left (${kept.cid})`,
        node.countOf('/orivon/import', 'POST') === 2 && importedAs.includes(`Kept ${FOLDER}/dist on this computer: 2 files, ${String(bytes)} bytes. Its content id is ${kept.cid}.`) && kept.cid === (await buildDag(files)).root.toString())
      check('and the model was told nothing of the files: no word of the page, no name of a file, and no byte of the folder\'s CAR passed through it', !importedAs.includes('Tomatoes') && !importedAs.includes('index.html') && !importedAs.includes('style.css') && !importedAs.includes(Buffer.from(kept.car).toString('base64').slice(0, 40)))
      // The call to open the preview answered the address of a copy of the folder; the model was told it, and the person opens it as any address.
      const previewed = await lastRequestOf(journey, 4)
      const address = /ipfskept:\/\/([a-z2-7]{26})/.exec(previewed)
      check(`the call that opens the preview answered the address of a copy of the folder, which names neither the folder nor the site (${JSON.stringify(address?.[0])})`, address !== null && !previewed.includes(kept.cid) && !previewed.includes(FOLDER))
      const copy = address?.[0] ?? ''
      const copySpace = await keptSpaceOf(address?.[1] ?? '')
      check('and the copy is a second import, into a space of its own that no pin or announce names', node.calls.filter((call) => call.method === 'POST' && call.path === '/orivon/import' && call.partition === copySpace).length === 1 &&
        node.calls.filter((call) => call.method === 'POST' && call.path.startsWith('/orivon/pin/')).length === 0)
      const copyUrl = `https://${address?.[1] ?? ''}.ipfskept.orivon/`
      const agentTab = (await activeTabInfo(run.chrome)).activeId as string
      await runCommand(run.chrome, 'tab.new')
      await clickAddressBarRetrying(run.chrome, copy)
      check('the address opens in a tab of its own', await waitFor(() => findViewShowing(app, run.chrome, copyUrl) !== undefined, 30_000))
      const preview = findViewShowing(app, run.chrome, copyUrl)
      await preview?.waitForSelector('h1')
      check('and shows the page the agent wrote', await preview?.locator('h1').textContent() === 'Garden notes' && await preview?.locator('p').textContent() === 'Tomatoes in May, beans in June.')
      // The style sheet the copy serves is the file the build left: the files the person looks at are the files of the content id announced below.
      await clickAddressBarRetrying(run.chrome, `${copy}/style.css`)
      const plain = (text: string | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim()
      check('and serves the style sheet the build left', await waitFor(async () => plain(await findViewShowing(app, run.chrome, `${copyUrl}style.css`)?.evaluate(() => document.body?.innerText ?? '')) === plain(files['style.css']), 30_000))
      check('and nothing is announced, uploaded or signed while the person looks', !(await peerHas(journey, kept.cid)) && provides() === 0 && swarm.posts('/bzz').length === 0 && chain.mined.length === 0)
      const copyTab = (await activeTabInfo(run.chrome)).activeId as string
      await run.chrome.evaluate((id) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(id) }, copyTab)
      await run.chrome.evaluate((id) => { (window as unknown as { orivonShell: { activateTab: (id: string) => void } }).orivonShell.activateTab(id) }, agentTab)
      await waitFor(async () => (await activeTabInfo(run.chrome)).activeId === agentTab, 15_000)

      // ---- 3. the plan to publish, then the announce, the upload and the name, each on its sheets ----
      const published = await sendTask(journey, panel, publishSteps(kept), 'Publish it and point site.eth at it', [
        { kind: 'question', press: 'Go ahead' },
        { kind: 'confirm', press: 'Confirm' },
        { kind: 'question', press: 'Allow', meanwhile: async () => { check('nothing has been announced while the gate\'s question is up', !(await peerHas(journey!, kept.cid)) && provides() === 0) } },
        { kind: 'confirm', press: 'Confirm' },
        { kind: 'confirm', press: 'Confirm' },
        { kind: 'confirm', press: 'Confirm' },
        { kind: 'question', press: 'Allow', meanwhile: () => { check('nothing has been uploaded while the question for Swarm is up', swarm.posts('/bzz').length === 0) } },
        { kind: 'confirm', press: 'Confirm' }
      ])
      const [plan2, announce, announceAsk, begun, part, upload, uploadAsk, naming] = published.sheets
      const plan = questionOf(plan2)
      check(`the second plan names the five calls in the group's own words, each with the agent's reason (${JSON.stringify(plan.detail)})`,
        plan.title === `${AGENT_NAME} plans these steps` && plan.facts.join(' ').includes('Steps: 5, and all of them ask you each time') && plan.detail.includes('Publish files from this computer to the IPFS network (provide), asks you each time') &&
        ['uploadBegin', 'uploadChunk', 'upload'].every((fn) => plan.detail.includes(`Publish files to Swarm (${fn}), asks you each time`)) && plan.detail.includes('Change where your names point (setRecord), asks you each time') &&
        [IPFS_WHY, SWARM_WHY, NAME_WHY].every((why) => plan.detail.includes(`The agent says: "${why}"`)))
      check(`the announce is a sheet for provide with the content id in full and the agent's reason apart (${confirmOf(announce).headline})`,
        confirmOf(announce).headline === 'Call provide of IPFS' && confirmOf(announce).payloadRows.join(' ').includes(kept.cid) && reasonOf(announce) === IPFS_WHY)
      const announced = questionOf(announceAsk)
      check(`then the gate's question for the call, made of the standard's words: the group's words and that it may not be possible to take back, the standard, the folder's address in its short form and never in full, what the integration learns, and Not now first (${JSON.stringify(announced.title)})`,
        announced.title === TITLE && announced.warning && announced.buttons.join() === 'Not now,Allow' && announced.message.includes(`asks to: ${IPFS.groups.publish.words}.`) && announced.message.includes('may not be possible to take back') &&
        announced.detail.includes(IPFS.groups.publish.privacy) && announced.facts.includes(`Standard: ${IPFS.title}`) && announced.facts.includes(`Address: ${shortAddress(kept.cid)}`) &&
        !announced.facts.join('\n').includes(kept.cid) && announced.facts.includes(`What the integration learns: ${IPFS.groups.publish.learns}`))
      check(`and no sheet of the scan came between them: the files were read and nothing in them was to be put to the person`, [announce, announceAsk, begun, part, upload, uploadAsk].every((sheet) => !describeTitle(sheet).includes('Check before publishing')))
      check(`each call of the upload is its own sheet with the agent's reason apart (${JSON.stringify([begun, part, upload].map((sheet) => confirmOf(sheet).headline))})`,
        [begun, part, upload].map((sheet) => confirmOf(sheet).headline).join('|') === 'Call uploadBegin of Swarm|Call uploadChunk of Swarm|Call upload of Swarm' && [begun, part, upload].every((sheet) => reasonOf(sheet) === SWARM_WHY))
      const uploading = questionOf(uploadAsk)
      check(`then the gate's question for the upload, made of the Swarm standard's words: it may not be possible to take back, what the integration learns, and Not now first (${JSON.stringify(uploading)})`,
        uploading.title === TITLE && uploading.warning && uploading.buttons.join() === 'Not now,Allow' && uploading.message.includes(`asks to: ${SWARM.groups.publish.words}.`) && uploading.message.includes('may not be possible to take back') &&
        uploading.detail.includes(SWARM.groups.publish.privacy) && uploading.facts.includes(`Standard: ${SWARM.title}`) && uploading.facts.includes(`What the integration learns: ${SWARM.groups.publish.learns}`))
      check(`the change of the name is a sheet too, with the name, the address and the agent's reason apart, and is the last: the wallet drew none (${String(published.sheets.length)})`,
        published.sheets.length === 8 && confirmOf(naming).headline === 'Call setRecord of Names' && confirmOf(naming).payloadRows.join(' ').includes(NAME) && reasonOf(naming) === NAME_WHY)
      const doneCalls = published.card?.steps.map((step) => step.calls[0] ?? '') ?? []
      check(`the task is done in five steps with the plan allowed, the announce and the upload done and the change of the name failed, nothing having answered it (${JSON.stringify(doneCalls)})`,
        published.card?.heading === 'Done in 5 steps' && doneCalls.slice(0, 3).join('|') === `plan: done the person allowed it|IPFS_0_2 provide: done|publish_folder: done published 2 files, ${String(bytes)} bytes` && doneCalls[3]?.startsWith('NAMES_0_2 setRecord: failed') === true)

      // ---- 4. one content id: what the peer, the Swarm node and the chain were given is what was previewed ----
      check('the peer behind the relay holds the folder, announced once', await peerHas(journey, kept.cid) && provides() === 1)
      const sent = swarm.posts('/bzz')
      const uploaded = sent[0] === undefined ? {} : filesOfTar(sent[0].body)
      check(`the Swarm node was sent one collection under the person's batch with exactly the files of the build (${JSON.stringify(Object.keys(uploaded))})`,
        sent.length === 1 && sent[0]?.headers['swarm-postage-batch-id'] === BATCH && sent[0].headers['swarm-collection'] === 'true' && sent[0].headers['swarm-index-document'] === 'index.html' && JSON.stringify(uploaded) === JSON.stringify(files))
      check('and the content id of those files is the one that was kept and previewed', Object.keys(uploaded).length > 0 && (await buildDag(uploaded)).root.toString() === kept.cid)
      check('the chain mined nothing and the name still points where it did', chain.mined.length === 0 && chain.contenthashOf(NAME) === BEFORE_HEX)

      // ---- 5. the report counts the calls and says nothing of the site ----
      let counted = (await reportedCounts(app, run.chrome))
      await waitFor(async () => { counted = (await reportedCounts(app, run!.chrome)); return counted?.codes?.calls['NAMES_0_2']?.failed === 1 }, 30_000)
      const callsOf = (code: string): string => JSON.stringify(counted?.codes?.calls[code])
      check(`the report counts the calls by code and by how they ended, the plans, the build and the template (${JSON.stringify([counted?.codes, counted?.builds])})`,
        callsOf('IPFS_0_2') === JSON.stringify({ ok: 5, invalid: 0, denied: 0, failed: 0, declined: 0 }) && callsOf('SWARM_0_4') === JSON.stringify({ ok: 3, invalid: 0, denied: 0, failed: 0, declined: 0 }) &&
        callsOf('NAMES_0_2') === JSON.stringify({ ok: 0, invalid: 0, denied: 0, failed: 1, declined: 0 }) && JSON.stringify(counted?.codes?.plans) === JSON.stringify({ allowed: 2, declined: 0, failed: 0 }) &&
        counted?.builds?.endings['ok'] === 1 && counted?.builds?.templates['static'] === 1)
      const preview2 = await reportPreview(app)
      const leaked = [kept.cid, NAME, FOLDER, 'Tomatoes', 'Garden notes', STORE_WHY, IPFS_WHY, SWARM_WHY, NAME_WHY, 'garden-1'].filter((words) => preview2.includes(words))
      check(`and says nothing of the folder, the content id, the name, the page or the agent's reasons (${JSON.stringify(leaked)})`, preview2 !== '' && leaked.length === 0)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await journey?.close()
    }
  })
}, TEST_TIMEOUT_MS)

/** What a sheet is titled, for a check that a kind of sheet did not come. */
function describeTitle (sheet: Sheet | undefined): string {
  if (sheet === undefined) return ''
  return sheet.kind === 'question' ? sheet.said.title : sheet.said.headline
}

