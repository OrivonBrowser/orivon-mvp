// A site described to the AI agent that comes with the browser goes out under the person's name, in the real shell, over the scripted models of
// test/apps/integrations/scripted-model/ and fixtures that stand in for the IPFS node and a peer behind its relay, the Swarm node, and the chain
// that holds the person's name. The person describes a site; the agent starts it from a template, writes its page and builds it; keeps the built folder
// on this computer, announced to no one, and opens its sealed preview, which the person looks at; then declares a plan the person accepts, and every
// write in it is its own sheet with the browser's facts: the announce (and the browser's own question for it, after the scan finds nothing), the Swarm
// upload (likewise) and the change of the name, which the person's wallet signs. The bytes previewed, scanned, announced, uploaded and named are
// one content id, worked out here from the files the build leaves, and nothing was announced, uploaded or signed before the person pressed.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-agent-site-journey.test.ts
import { bytesToHex } from 'viem'
import { afterAll, expect, it } from 'vitest'
import { AGENT_NAME } from '../../src/builtin-agent/declaration.js'
import type { PublishScanReading } from '../../src/main/diagnostics/diagnostics-facts.js'
import { encodeContenthash } from '../../src/protocols/resolution/contenthash-encode.js'
import { buildDag } from '../../src/protocols/ipfs/tests/dag.test-helpers.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { confirmGone } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { reportedAgent } from './ai-agent-panel-support.js'
import { startAgent } from './builtin-agent-task-support.js'
import {
  BEFORE_ADDRESS, BEFORE_HEX, FOLDER, IPFS_WHY, NAME, NAME_WHY, STORE_WHY, SWARM_WHY, builtFiles, describedSite, keepAndPreview, keptAs, lastRequestOf, launchJourney, peerHas,
  printing, publishSteps, reportPreview, sendTask, shortOf, PAGE
} from './builtin-agent-journey-support.js'
import type { Journey, Sheet } from './builtin-agent-journey-support.js'
import { BATCH, filesOfTar } from './swarm-publish-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const hexOf = (address: string): string => {
  const encoded = encodeContenthash(address)
  if (!encoded.ok) throw new Error(`not an address: ${address}`)
  return bytesToHex(encoded.bytes)
}

const gateReading = async (journey: Journey): Promise<PublishScanReading> =>
  await journey.run.app.evaluate(() => (globalThis as unknown as { __orivonDevPublishGate: { stats: { reading: () => unknown } } }).__orivonDevPublishGate.stats.reading()) as PublishScanReading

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

it('[app:builtin-ai-agent-publishes-a-described-site-as-one-content-id] [app:builtin-ai-agent-keeps-a-built-folder-without-the-model-handling-its-bytes] a site the person describes is built, kept unannounced and previewed, then announced to IPFS, uploaded to Swarm and set as the target of the person\'s name, each write after the plan and its own sheet, and what was previewed, scanned, announced, uploaded and named is one content id', async () => {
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
      check(`the node kept one folder, and the tool told the model its content id, its files and its bytes, which is the content id the tests' own DAG builder works out from the files the build left (${kept.cid})`,
        node.countOf('/orivon/import', 'POST') === 1 && importedAs.includes(`Kept ${FOLDER}/dist on this computer: 2 files, ${String(bytes)} bytes. Its content id is ${kept.cid}.`) && kept.cid === (await buildDag(files)).root.toString())
      check('and the model was told nothing of the files: no word of the page, no name of a file, and no byte of the folder\'s CAR passed through it', !importedAs.includes('Tomatoes') && !importedAs.includes('index.html') && !importedAs.includes('style.css') && !importedAs.includes(Buffer.from(kept.car).toString('base64').slice(0, 40)))
      const previewUrl = `https://${kept.cid}.ipfs.orivon/`
      check('the preview of that content id is open in a tab', await waitFor(() => findViewShowing(app, run.chrome, previewUrl) !== undefined, 30_000))
      const preview = findViewShowing(app, run.chrome, previewUrl)
      await preview?.waitForSelector('h1')
      check('and shows the page the agent wrote, in a page that has no orivon object', await preview?.locator('h1').textContent() === 'Garden notes' && await preview?.locator('p').textContent() === 'Tomatoes in May, beans in June.' &&
        await preview?.evaluate(() => typeof (window as unknown as { orivon?: unknown }).orivon) === 'undefined')
      check('and nothing is announced, uploaded or signed while the person looks', !(await peerHas(journey, kept.cid)) && provides() === 0 && swarm.posts('/bzz').length === 0 && chain.mined.length === 0)
      check('the scan has not run: nothing is checked until something is to leave', (await gateReading(journey)).scans === 0)

      // ---- 3. the plan to publish, then the announce, the upload and the name, each on its sheets ----
      const published = await sendTask(journey, panel, publishSteps(kept), 'Publish it and point site.eth at it', [
        { kind: 'question', press: 'Go ahead' },
        { kind: 'confirm', press: 'Confirm' },
        { kind: 'question', press: 'Publish', meanwhile: async () => { check('nothing has been announced while the browser\'s own question is up', !(await peerHas(journey!, kept.cid)) && provides() === 0) } },
        { kind: 'confirm', press: 'Confirm' },
        { kind: 'question', press: 'Publish', meanwhile: () => { check('nothing has been uploaded while the question for Swarm is up', swarm.posts('/bzz').length === 0) } },
        { kind: 'confirm', press: 'Confirm', meanwhile: () => { check('nothing has been signed while the wallet\'s sheet is up', chain.mined.length === 0 && chain.contenthashOf(NAME) === BEFORE_HEX) } }
      ])
      const [plan2, announce, announceAsk, upload, uploadAsk, rename] = published.sheets
      const plan = questionOf(plan2)
      check(`the second plan names the three writes in the group's own words, each with the agent's reason (${JSON.stringify(plan.detail)})`,
        plan.title === `${AGENT_NAME} plans these steps` && plan.facts.join(' ').includes('Steps: 3, and all of them ask you each time') && plan.detail.includes('Publish files from this computer to the IPFS network (provide), asks you each time') &&
        plan.detail.includes('Publish files to Swarm (upload), asks you each time') && plan.detail.includes('Change where your names point (setRecord), asks you each time') &&
        [IPFS_WHY, SWARM_WHY, NAME_WHY].every((why) => plan.detail.includes(`The agent says: "${why}"`)))
      check(`the announce is a sheet for provide with the content id in full and the agent's reason apart (${confirmOf(announce).headline})`,
        confirmOf(announce).headline === 'Call provide of IPFS' && confirmOf(announce).payloadRows.join(' ').includes(kept.cid) && reasonOf(announce) === IPFS_WHY)
      const announced = questionOf(announceAsk)
      check(`then the browser's own question for the site, which names the folder in its short form, where it will be reachable and that it cannot be taken back (${JSON.stringify(announced.title)})`,
        announced.title === 'Publish this site?' && announced.warning && announced.buttons.join() === 'Not now,Publish' && announced.facts.join('\n').includes(`Folder: ${shortOf(kept.cid)}`) && !announced.facts.join('\n').includes(kept.cid) &&
        announced.facts.join('\n').includes('Reachable: from this computer, directly, through a port your router opens or, when it opens none, a hole punched in it, or through the relay you set') && `${announced.message} ${announced.facts.join(' ')}`.includes('cannot be taken back'))
      check('and no sheet of the scan came between them: the files were read and nothing in them was to be put to the person', [announce, announceAsk, upload, uploadAsk, rename].every((sheet) => !describeTitle(sheet).includes('Check before publishing')))
      check(`the upload is a sheet for upload with the same content id and the agent's reason apart (${confirmOf(upload).headline})`,
        confirmOf(upload).headline === 'Call upload of Swarm' && confirmOf(upload).payloadRows.join(' ').includes(kept.cid) && reasonOf(upload) === SWARM_WHY)
      const uploading = questionOf(uploadAsk)
      check(`then the browser's own question for Swarm, which names the folder, its files, the batch and the room, and that it cannot be taken back (${JSON.stringify(uploading.facts)})`,
        uploading.title === 'Publish this site to Swarm?' && uploading.buttons.join() === 'Not now,Publish' && uploading.facts.join('\n').includes(`Folder: ${shortOf(kept.cid)}, 2 files`) &&
        uploading.facts.join('\n').includes(`under batch ${BATCH.slice(0, 8)}...${BATCH.slice(-4)}`) && `${uploading.message} ${uploading.facts.join(' ')}`.includes('cannot be taken back'))
      const named = confirmOf(rename)
      const nameRows = named.payloadRows.join('\n')
      check(`the name change is the wallet's sheet, with the name, the address it holds, the new address, the fee and that this browser published that address for the site (${named.headline})`,
        named.headline === `Change where ${NAME} points` && nameRows.includes(`Name: ${NAME}`) && nameRows.includes(`Now: ${BEFORE_ADDRESS}`) && nameRows.includes(`New: ipfs://${kept.cid}`) && nameRows.includes('Published here: Yes, for this site') &&
        /Fee: up to .* ETH/.test(named.shellRows.join('\n')) && /Network: Ethereum/.test(named.shellRows.join('\n')))
      const doneCalls = published.card?.steps.map((step) => step.calls[0] ?? '') ?? []
      check(`the task is done in five steps with the plan allowed and the three writes done (${JSON.stringify(doneCalls)})`,
        published.card?.heading === 'Done in 5 steps' && doneCalls.join('|') === 'plan: done the person allowed it|IPFS_0_2 provide: done|SWARM_0_2 upload: done|NAMES_0_2 setRecord: done|')

      // ---- 4. one content id: what the peer, the Swarm node and the chain were given is what was previewed ----
      check('the peer behind the relay holds the folder, announced once', await peerHas(journey, kept.cid) && provides() === 1)
      const sent = swarm.posts('/bzz')
      const uploaded = sent[0] === undefined ? {} : filesOfTar(sent[0].body)
      check(`the Swarm node was sent one collection under the person's batch with exactly the files of the build (${JSON.stringify(Object.keys(uploaded))})`,
        sent.length === 1 && sent[0]?.headers['swarm-postage-batch-id'] === BATCH && sent[0].headers['swarm-collection'] === 'true' && sent[0].headers['swarm-index-document'] === 'index.html' && JSON.stringify(uploaded) === JSON.stringify(files))
      check('and the content id of those files is the one that was kept and previewed', Object.keys(uploaded).length > 0 && (await buildDag(uploaded)).root.toString() === kept.cid)
      check(`the chain mined the one signed change and the name now points at ipfs://${kept.cid}`, chain.mined.length === 1 && chain.contenthashOf(NAME) === hexOf(`ipfs://${kept.cid}`) && chain.contenthashOf(NAME) !== BEFORE_HEX)
      const reading = await gateReading(journey)
      check(`the scan read the two files of the folder before the announce and again before the upload, found nothing, and put nothing to the person (${JSON.stringify(reading)})`,
        reading.scans === 2 && reading.files === 4 && reading.clean === 2 && reading.blocked === 0 && reading.incomplete === 0 && reading.bytes === 2 * bytes)

      // ---- 5. the report counts the calls and says nothing of the site ----
      let counted = (await reportedAgent(app, run.chrome)).builtIn
      await waitFor(async () => { counted = (await reportedAgent(app, run!.chrome)).builtIn; return counted?.codes?.calls['NAMES_0_2']?.ok === 1 }, 30_000)
      const callsOf = (code: string): string => JSON.stringify(counted?.codes?.calls[code])
      check(`the report counts the calls by code and by how they ended, the plans, the build and the template (${JSON.stringify([counted?.codes, counted?.builds])})`,
        callsOf('IPFS_0_2') === JSON.stringify({ ok: 5, invalid: 0, denied: 0, failed: 0, declined: 0 }) && callsOf('SWARM_0_2') === JSON.stringify({ ok: 1, invalid: 0, denied: 0, failed: 0, declined: 0 }) &&
        callsOf('NAMES_0_2') === JSON.stringify({ ok: 1, invalid: 0, denied: 0, failed: 0, declined: 0 }) && JSON.stringify(counted?.codes?.plans) === JSON.stringify({ allowed: 2, declined: 0, failed: 0 }) &&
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

