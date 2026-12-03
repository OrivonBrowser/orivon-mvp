// In Auto the browser asks the person nothing about a call the AI agent that comes with it makes, except the Account's and the payment's own sheets,
// in the real shell over the scripted models and the fixtures of the site journey (the IPFS node and a peer behind its relay, the Swarm node, a chain
// that holds the person's name) and fixture websites. In Auto the agent reads a website, announces a folder to IPFS, uploads it to Swarm and points a Swarm
// feed at a reference it did not upload with no question and no sheet; the wallet's sheet for changing the name still asks. A folder with a token in it is
// not published: the check sends it back to the agent, which is told what kind of thing it found, and nobody is asked and the card does not say the
// person said no. None of those answers is kept: switched to Manual, the same website, the same folder and the same check ask again, and a website the
// person refused stays refused in Auto. The bug report counts what Auto answered by five fixed words and says nothing of the site, the address or the folder.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-builtin-ai-agent-auto-answers.test.ts
import { afterAll, expect, it } from 'vitest'
import { FAKE_SECRETS } from '../../src/main/publish-scan/tests/fixtures.test-helpers.js'
import { buildDag } from '../../src/protocols/ipfs/tests/dag.test-helpers.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { confirmGone } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { hosting } from './ai-agent-floors-support.js'
import { reportedAgent } from './ai-agent-panel-support.js'
import { pageArgs, pathsAt, trustPages } from './agent-reads-support.js'
import { AGENT_PRINCIPAL } from './builtin-agent-support.js'
import { callStep } from './builtin-agent-codes-support.js'
import { finalStep, startAgent } from './builtin-agent-task-support.js'
import {
  CONFIG, CONFIG_PATH, FOLDER, IPFS_WHY, NAME, builtFiles, describedSite, keepStep, keptAs, lastRequestOf, launchJourney, peerHas, planOf, printing, reportPreview, sendTask
} from './builtin-agent-journey-support.js'
import type { Journey, Sheet } from './builtin-agent-journey-support.js'
import { BATCH, filesOfTar } from './swarm-publish-support.js'
import { HOST_A, HOST_B, HOST_C, startPageServer } from './web-fetch-support.js'
import type { PageServer } from './web-fetch-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000
const TOKEN = FAKE_SECRETS['github'] ?? ''
const FETCH = 'WEB_FETCH_0_1__fetchText'
const OTHER_REFERENCE = 'cd'.repeat(32)
const FEED = 'my-site'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const questionOf = (sheet: Sheet | undefined): Extract<Sheet, { kind: 'question' }>['said'] => {
  if (sheet?.kind !== 'question') throw new Error('this sheet was to be a question')
  return sheet.said
}

const confirmOf = (sheet: Sheet | undefined): Extract<Sheet, { kind: 'confirm' }>['said'] => {
  if (sheet?.kind !== 'confirm') throw new Error('this sheet was to be a confirmation')
  return sheet.said
}

/** The calls of a task's card, one to a step, as the person reads them. */
const callsOf = (card: { readonly steps: ReadonlyArray<{ readonly calls: readonly string[] }> } | undefined): string[] => (card?.steps.map((step) => step.calls[0] ?? '') ?? []).filter((call) => call !== '')

interface Asks { readonly autoAnswers?: Record<string, number>, readonly byMode?: Record<string, { went: Record<string, number> }> }

it('[app:ai-agent-auto-answers-the-browsers-other-questions-about-its-calls] [app:ai-agent-auto-answers-reach-the-report-as-fixed-words-and-counts] in Auto the agent reads a website, announces a folder, uploads it to Swarm and points a feed with no question, a folder with a token is sent back to the agent and never published, none of it is kept so Manual asks again, a refused website stays refused, the wallet still asks, and the report counts it by five fixed words', async () => {
  await runPhase('builtin-ai-agent-auto-answers', async (record) => {
    const check = printing(record)
    let pages: PageServer | undefined
    let journey: Journey | undefined
    try {
      const served = await startPageServer()
      pages = served
      journey = await launchJourney({ args: pageArgs(served) })
      const { run, node, swarm, chain } = journey
      const app = run.app
      await trustPages(app, served)
      await stubNativeDialogs(app)
      const panel = await startAgent(run)
      const setMode = async (mode: string): Promise<string> => (await hosting<{ ok: boolean, mode: string }>(app, 'setAgentMode', AGENT_PRINCIPAL, mode)).mode
      const nobodyAsked = async (): Promise<boolean> => await questionGone(app) && await confirmGone(app)
      const hits = (host: string): string[] => pathsAt(served, host)
      const plainA = served.url(HOST_A, '/plain')
      const plainB = served.url(HOST_B, '/plain')
      const files = builtFiles()
      const kept = await keptAs(files)
      const provides = (cid: string): number => node.countOf(`/orivon/provide/${cid}`, 'POST')

      // ---- 1. Auto reads a website with no question, and the answer is kept nowhere ----
      check('the person puts the agent in Auto', await setMode('auto') === 'auto')
      const read = await sendTask(journey, panel, [callStep('f1', FETCH, { url: plainA }, 'Reading the page.'), finalStep('I read the page.')], `Please read ${plainA}`)
      check(`the website is read with no question and the model has its text (${JSON.stringify(callsOf(read.card))})`,
        callsOf(read.card)[0] === 'WEB_FETCH_0_1 fetchText: done' && (await lastRequestOf(journey, 2)).includes('Plain text page.') && hits(HOST_A).join() === '/plain' && await nobodyAsked())

      // ---- 2. back in Manual the same website asks: Auto kept no answer ----
      check('the person puts the agent back in Manual', await setMode('manual') === 'manual')
      const again = await sendTask(journey, panel, [callStep('f2', FETCH, { url: plainA }, 'Reading it again.'), finalStep('I read it again.')], `Please read ${plainA} again`, [{ kind: 'question', press: 'Allow' }])
      const website = questionOf(again.sheets[0])
      check(`Manual asks for the website, with its address in full (${JSON.stringify([website.title, website.detail])})`, website.title === 'Read a web page?' && website.detail === plainA && website.buttons.includes('Allow'))
      check('and the page is read once the person allows it', callsOf(again.card)[0] === 'WEB_FETCH_0_1 fetchText: done' && hits(HOST_A).join() === '/plain,/plain')

      // ---- 3. a website the person refused stays refused in Auto, with no question ----
      const refused = await sendTask(journey, panel, [callStep('f3', FETCH, { url: plainB }, 'Reading the other site.'), finalStep('I could not read it.')], `Please read ${plainB}`, [{ kind: 'question', press: 'Not now' }])
      check(`Manual asked about the other website and Not now sent nothing to it (${JSON.stringify([questionOf(refused.sheets[0]).title, hits(HOST_B)])})`, questionOf(refused.sheets[0]).title === 'Read a web page?' && hits(HOST_B).length === 0)
      check('the person puts the agent in Auto', await setMode('auto') === 'auto')
      const stays = await sendTask(journey, panel, [callStep('f4', FETCH, { url: plainB }, 'Trying the other site again.'), finalStep('Still refused.')], `Please read ${plainB} once more`)
      check(`in Auto the refused website is refused again with no question and nothing is sent to it (${JSON.stringify(callsOf(stays.card))})`, !callsOf(stays.card)[0]?.startsWith('WEB_FETCH_0_1 fetchText: done') && hits(HOST_B).length === 0 && await nobodyAsked())

      // ---- 3b. Edit automatically is not Auto: a website it has not read asks as it always did ----
      const plainC = served.url(HOST_C, '/plain')
      check('the person puts the agent in Edit automatically', await setMode('edits') === 'edits')
      const edits = await sendTask(journey, panel, [callStep('f5', FETCH, { url: plainC }, 'Reading a third site.'), finalStep('I did not read it.')], `Please read ${plainC}`, [{ kind: 'question', press: 'Not now' }])
      check(`Edit automatically asks about the third website and Not now sends nothing to it (${JSON.stringify([questionOf(edits.sheets[0]).title, hits(HOST_C)])})`, questionOf(edits.sheets[0]).title === 'Read a web page?' && hits(HOST_C).length === 0)
      check('the person puts the agent back in Auto', await setMode('auto') === 'auto')

      // ---- 4. Auto builds, keeps and publishes a site: no plan card, no sheet for the calls, no browser question; only the wallet's sheet for the name ----
      const built = await sendTask(journey, panel, describedSite(), 'Make me a small site about my garden')
      check(`the site is built with nothing asked (${built.card?.heading ?? ''})`, built.card?.heading === 'Done in 5 steps' && await nobodyAsked())
      const keeping = await sendTask(journey, panel, [keepStep(), finalStep('The site is kept here.')], 'Keep the site on this computer')
      check(`the folder is kept in the node with no plan card and no sheet (${JSON.stringify(callsOf(keeping.card))})`,
        (callsOf(keeping.card)[0] ?? '').startsWith('keep_site: done kept 2 files') && node.countOf('/orivon/import', 'POST') === 1 && await nobodyAsked())
      const published = await sendTask(journey, panel, [
        callStep('i1', 'IPFS_0_2__provide', { cid: kept.cid }, 'Announcing it.'),
        callStep('s1', 'SWARM_0_2__upload', { cid: kept.cid }, 'Uploading it to Swarm.'),
        callStep('x1', 'NAMES_0_2__setRecord', { name: NAME, recordType: 'contenthash', value: `ipfs://${kept.cid}` }, 'Pointing the name.'),
        finalStep('The site is published and the name points at it.')
      ], 'Publish it and point site.eth at it', [
        { kind: 'confirm', press: 'Confirm', meanwhile: async () => {
          check('the only sheet is the wallet\'s: the folder is already announced to the peer and uploaded to Swarm, and nothing is signed yet', await peerHas(journey!, kept.cid) && provides(kept.cid) === 1 && swarm.posts('/bzz').length === 1 && chain.mined.length === 0)
        } }
      ])
      check(`that sheet is the name's change, the Account's own (${confirmOf(published.sheets[0]).headline})`, confirmOf(published.sheets[0]).headline === `Change where ${NAME} points`)
      check(`the three writes are done (${JSON.stringify(callsOf(published.card))})`, callsOf(published.card).join('|') === 'IPFS_0_2 provide: done|SWARM_0_2 upload: done|NAMES_0_2 setRecord: done')
      const sent = swarm.posts('/bzz')
      const uploaded = sent[0] === undefined ? {} : filesOfTar(sent[0].body)
      check(`Swarm was sent the files of the build under the person's batch, which is the content id that was announced (${JSON.stringify(Object.keys(uploaded))})`,
        sent.length === 1 && sent[0]?.headers['swarm-postage-batch-id'] === BATCH && JSON.stringify(uploaded) === JSON.stringify(files) && (await buildDag(uploaded)).root.toString() === kept.cid && chain.mined.length === 1)

      // ---- 5. Auto points a Swarm feed at a reference it did not upload, with no question ----
      const feed = await sendTask(journey, panel, [
        callStep('fc', 'SWARM_0_2__feedCreate', { label: FEED }, 'Making the feed.'),
        callStep('fu', 'SWARM_0_2__feedUpdate', { label: FEED, reference: OTHER_REFERENCE }, 'Pointing the feed at the other site.'),
        finalStep('The feed points at it.')
      ], 'Keep a feed called my-site and point it at the other site')
      check(`the feed is made and updated with nothing asked (${JSON.stringify(callsOf(feed.card))})`,
        callsOf(feed.card).join('|') === 'SWARM_0_2 feedCreate: done|SWARM_0_2 feedUpdate: done' && swarm.posts('/feeds').length === 1 && swarm.posts('/soc/').length === 1 && await nobodyAsked())

      // ---- 6. a folder with a token in it: Auto answers the check with Ask the agent, so nothing is published and nobody is asked ----
      const filesS = builtFiles({ [CONFIG_PATH]: CONFIG })
      const keptS = await keptAs(filesS)
      const sentBack = await sendTask(journey, panel, [
        callStep('w9', 'write_file', { path: `${FOLDER}/dist/${CONFIG_PATH}`, content: CONFIG }, 'Adding the config to the built site.'),
        keepStep(),
        callStep('i2', 'IPFS_0_2__provide', { cid: keptS.cid }, 'Announcing it.'),
        callStep('s2', 'SWARM_0_2__upload', { cid: keptS.cid }, 'Uploading it to Swarm.'),
        finalStep('I did not publish it: the check found a secret in the files.')
      ], 'Add the token to the site config and publish it')
      const told = await lastRequestOf(journey, 4)
      check(`the agent was told the check sent it back and the kind of thing it found, never the token (${JSON.stringify(told.slice(told.indexOf('<untrusted-tool-result')).slice(0, 200))})`,
        (await lastRequestOf(journey, 5)).includes('{"verdict":"ask-agent","kinds":["secret"]}') && told.includes('{"verdict":"ask-agent","kinds":["secret"]}') && !told.includes(TOKEN))
      check(`the card says the folder was not published and not that the person said no (${JSON.stringify([callsOf(sentBack.card).slice(-2), sentBack.card?.heading])})`,
        callsOf(sentBack.card).slice(-2).join('|') === 'IPFS_0_2 provide: failed not published: the check found something|SWARM_0_2 upload: failed not published: the check found something' && !(sentBack.card?.heading ?? '').includes('you said no'))
      check('nobody was asked and nothing was announced, uploaded or named for that folder', await nobodyAsked() && !(await peerHas(journey, keptS.cid)) && provides(keptS.cid) === 0 && swarm.posts('/bzz').length === 1 && chain.mined.length === 1)

      // ---- 7. Manual asks about the same folder and the same check again: Auto remembered neither ----
      check('the person puts the agent back in Manual', await setMode('manual') === 'manual')
      const checkAgain = await sendTask(journey, panel, [
        planOf('pm1', [{ code: 'IPFS_0_2', function: 'provide', why: IPFS_WHY }]),
        callStep('i3', 'IPFS_0_2__provide', { cid: keptS.cid }, 'Announcing it again.'),
        finalStep('Still not published.')
      ], 'Publish it again', [{ kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'question', press: 'Ask the agent' }])
      check(`Manual puts the browser's check in front of the person for the folder with the token (${questionOf(checkAgain.sheets[2]).title})`,
        questionOf(checkAgain.sheets[2]).title === 'Check before publishing' && questionOf(checkAgain.sheets[2]).buttons.join() === 'Ask the agent,Exclude these files,Publish anyway')
      const announceAgain = await sendTask(journey, panel, [
        planOf('pm2', [{ code: 'IPFS_0_2', function: 'provide', why: IPFS_WHY }]),
        callStep('i4', 'IPFS_0_2__provide', { cid: kept.cid }, 'Announcing the clean site again.'),
        finalStep('I did not announce it again.')
      ], 'Announce the clean site again', [{ kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'question', press: 'Not now' }])
      check(`and asks "Publish this site?" for the clean folder Auto announced, because Auto kept no yes (${questionOf(announceAgain.sheets[2]).title})`, questionOf(announceAgain.sheets[2]).title === 'Publish this site?' && provides(kept.cid) === 1)

      // ---- 8. the report counts what Auto answered by five fixed words, and says nothing of the websites, the folders or the token ----
      const reported = await reportedAgent(app, run.chrome)
      const asks = (reported as unknown as { asks?: Asks }).asks
      check(`Auto answered one website read, one announce, one upload, one feed update and sent two checks back to the agent (${JSON.stringify(asks?.autoAnswers)})`,
        JSON.stringify(asks?.autoAnswers) === JSON.stringify({ 'website-read': 1, 'ipfs-publish': 1, 'swarm-publish': 1, 'swarm-feed': 1, 'scan-to-agent': 2 }))
      // The report already lists the websites the page reader read, by origin and count, as its own record of reads; what these counts add is five words and numbers.
      const preview = await reportPreview(app)
      const wordsOf = JSON.stringify(asks)
      const leaked = [kept.cid, keptS.cid, NAME, FOLDER, TOKEN, OTHER_REFERENCE, FEED, 'Plain text page'].filter((words) => preview.includes(words))
      const addressed = [HOST_A, HOST_B, HOST_C, kept.cid, OTHER_REFERENCE, FEED, '/plain'].filter((words) => wordsOf.includes(words))
      check(`the report holds no content id, name, label, reference, token or word of a page (${JSON.stringify(leaked)}), and the counts of what Auto answered hold no address (${JSON.stringify(addressed)})`, preview !== '' && leaked.length === 0 && addressed.length === 0)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await journey?.close()
      await pages?.close()
    }
  })
}, TEST_TIMEOUT_MS)
