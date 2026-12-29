// In Auto the browser asks the person nothing about a call the AI agent that comes with it makes, except one that signs or pays,
// in the real shell over the scripted models and the fixtures of the site journey (the IPFS node and a peer behind its relay, the Swarm node, a chain
// that holds the person's name) and fixture websites. In Auto the agent reads a website, announces a folder to IPFS and points a Swarm
// feed at a reference it did not upload with no question and no sheet: the four calls the standards mark (the announce, the upload of the folder to Swarm
// by the agent's own tool, the making of the feed and its update) ask the person "Allow this?" and Auto answers each; a change of the name is a signature
// that no sheet of the wallet asks about, so it is put to the person in Auto too, on a sheet and with no plan card, before the ENS resolver answers it unavailable.
// None of those answers is kept: switched to Manual, the same website and the same folder ask again, and a website the
// person refused stays refused in Auto. The bug report counts what Auto answered by fixed words, exactly one website read and the four marked calls, and says nothing of the site, the address or the folder.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/agent/e2e/e2e-builtin-ai-agent-auto-answers.test.ts
import { afterAll, expect, it } from 'vitest'
import { TITLE, shortAddress } from '../../../main/standards/confirm-each-call/confirm-sheet.js'
import { AUTO_ANSWERS } from '../../../standards/agent-modes.js'
import { buildDag } from '../../ipfs/library/tests/dag.test-helpers.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../../../../test/support/e2e-helpers.js'
import { confirmGone } from '../../../../test/support/confirm-support.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { hosting } from '../../../../test/integrations/ai-agent-floors-support.js'
import { reportedAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { pageArgs, pathsAt, trustPages } from '../../../../test/integrations/agent-reads-support.js'
import { AGENT_PRINCIPAL } from './builtin-agent-support.js'
import { callStep } from './builtin-agent-codes-support.js'
import { filesOfTar } from '../../../../test/integrations/swarm-publish-support.js'
import { finalStep, startAgent } from './builtin-agent-task-support.js'
import {
  BEFORE_HEX, FOLDER, IPFS_WHY, NAME, builtFiles, describedSite, keepStep, keptAs, lastRequestOf, launchJourney, peerHas, planOf, printing, publishStep, reportPreview, sendTask
} from './builtin-agent-journey-support.js'
import type { Journey, Sheet } from './builtin-agent-journey-support.js'
import { HOST_A, HOST_B, HOST_C, startPageServer } from '../../../../test/integrations/web-fetch-support.js'
import type { PageServer } from '../../../../test/integrations/web-fetch-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000
const FETCH = 'WEB_FETCH_0_1__fetchText'
const OTHER_REFERENCE = 'cd'.repeat(32)
const FEED = 'my-site'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const questionOf = (sheet: Sheet | undefined): Extract<Sheet, { kind: 'question' }>['said'] => {
  if (sheet?.kind !== 'question') throw new Error('this sheet was to be a question')
  return sheet.said
}

/** The calls of a task's card, one to a step, as the person reads them. */
const callsOf = (card: { readonly steps: ReadonlyArray<{ readonly calls: readonly string[] }> } | undefined): string[] => (card?.steps.map((step) => step.calls[0] ?? '') ?? []).filter((call) => call !== '')

interface Asks { readonly autoAnswers?: Record<string, number>, readonly byMode?: Record<string, { went: Record<string, number> }> }

// provisional: a site's setRecord answers unavailable until it is settled whether a site may change a record
it('[app:ai-agent-auto-answers-the-browsers-other-questions-about-its-calls] [app:ai-agent-auto-answers-reach-the-report-as-fixed-words-and-counts] in Auto the agent reads a website, announces a folder and points a feed with no question, none of it is kept so Manual asks again with the question every marked call raises, a refused website stays refused, a change of the name is asked on its own sheet all the same, and the report counts what Auto answered by fixed words', async () => {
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
      // An address the person typed is one the browser did not show the agent, so it asks about the address first, and then for the website.
      const refused = await sendTask(journey, panel, [callStep('f3', FETCH, { url: plainB }, 'Reading the other site.'), finalStep('I could not read it.')], `Please read ${plainB}`, [{ kind: 'question', press: 'Allow once' }, { kind: 'question', press: 'Not now' }])
      check(`Manual asked about the other website and Not now sent nothing to it (${JSON.stringify([refused.sheets.map((sheet) => questionOf(sheet).title), hits(HOST_B)])})`, refused.sheets.map((sheet) => questionOf(sheet).title).join('|') === 'Read this address?|Read a web page?' && hits(HOST_B).length === 0)
      check('the person puts the agent in Auto', await setMode('auto') === 'auto')
      const stays = await sendTask(journey, panel, [callStep('f4', FETCH, { url: plainB }, 'Trying the other site again.'), finalStep('Still refused.')], `Please read ${plainB} once more`)
      check(`in Auto the refused website is refused again with no question and nothing is sent to it (${JSON.stringify(callsOf(stays.card))})`, !callsOf(stays.card)[0]?.startsWith('WEB_FETCH_0_1 fetchText: done') && hits(HOST_B).length === 0 && await nobodyAsked())

      // ---- 3b. Edit automatically is not Auto: a website it has not read asks as it always did ----
      const plainC = served.url(HOST_C, '/plain')
      check('the person puts the agent in Edit automatically', await setMode('edits') === 'edits')
      const edits = await sendTask(journey, panel, [callStep('f5', FETCH, { url: plainC }, 'Reading a third site.'), finalStep('I did not read it.')], `Please read ${plainC}`, [{ kind: 'question', press: 'Allow once' }, { kind: 'question', press: 'Not now' }])
      check(`Edit automatically asks about the third website and Not now sends nothing to it (${JSON.stringify([edits.sheets.map((sheet) => questionOf(sheet).title), hits(HOST_C)])})`, edits.sheets.map((sheet) => questionOf(sheet).title).join('|') === 'Read this address?|Read a web page?' && hits(HOST_C).length === 0)
      check('the person puts the agent back in Auto', await setMode('auto') === 'auto')

      // ---- 4. Auto builds, keeps and publishes a site: no plan card, no sheet for the calls, no browser question; the change of the name alone is asked, on one sheet, then fails, nothing having answered it ----
      const built = await sendTask(journey, panel, describedSite(), 'Make me a small site about my garden')
      check(`the site is built with nothing asked (${built.card?.heading ?? ''})`, built.card?.heading === 'Done in 5 steps' && await nobodyAsked())
      const keeping = await sendTask(journey, panel, [keepStep(), finalStep('The site is kept here.')], 'Keep the site on this computer')
      check(`the folder is kept in the node with no plan card and no sheet (${JSON.stringify(callsOf(keeping.card))})`,
        (callsOf(keeping.card)[0] ?? '').startsWith('keep_site: done kept 2 files') && node.countOf('/orivon/import', 'POST') === 1 && await nobodyAsked())
      const published = await sendTask(journey, panel, [
        callStep('i1', 'IPFS_0_2__provide', { cid: kept.cid }, 'Announcing it.'),
        publishStep(),
        callStep('x1', 'NAMES_0_2__setRecord', { name: NAME, recordType: 'contenthash', value: `ipfs://${kept.cid}` }, 'Pointing the name.'),
        finalStep('The site is published, but the name could not be changed from here.')
      ], 'Publish it and point site.eth at it', [{ kind: 'confirm', press: 'Confirm', meanwhile: async () => { check('the folder is announced and uploaded before the one sheet, which nobody was asked about', await peerHas(journey!, kept.cid) && swarm.posts('/bzz').length === 1) } }])
      check('nobody was asked about the rest: the folder is announced to the peer and uploaded to Swarm, and nothing is signed', await nobodyAsked() && await peerHas(journey, kept.cid) && provides(kept.cid) === 1 && swarm.posts('/bzz').length === 1 && chain.mined.length === 0)
      const writes = callsOf(published.card)
      const naming = published.sheets[0]
      check(`the one sheet is for the change of the name, with no plan card before it (${JSON.stringify(published.sheets.map((sheet) => sheet.said))})`,
        published.sheets.length === 1 && naming?.kind === 'confirm' && naming.said.headline === 'Call setRecord of Names' && naming.said.payloadRows.join(' ').includes(NAME))
      check(`the announce and the upload are done and the change of the name failed (${JSON.stringify(writes)})`,
        writes[0] === 'IPFS_0_2 provide: done' && (writes[1] ?? '').startsWith('publish_folder: done published 2 files') && writes[2]?.startsWith('NAMES_0_2 setRecord: failed') === true && chain.contenthashOf(NAME) === BEFORE_HEX)
      const uploaded = filesOfTar(swarm.posts('/bzz')[0]!.body)
      check('Swarm was sent exactly the files of the folder that was announced', (await buildDag(uploaded)).root.toString() === kept.cid)

      // ---- 5. Auto points a Swarm feed at a reference it did not upload, with no question ----
      const feed = await sendTask(journey, panel, [
        callStep('fc', 'SWARM_0_4__feedCreate', { label: FEED }, 'Making the feed.'),
        callStep('fu', 'SWARM_0_4__feedUpdate', { label: FEED, reference: OTHER_REFERENCE }, 'Pointing the feed at the other site.'),
        finalStep('The feed points at it.')
      ], 'Keep a feed called my-site and point it at the other site')
      check(`the feed is made and updated with nothing asked (${JSON.stringify(callsOf(feed.card))})`,
        callsOf(feed.card).join('|') === 'SWARM_0_4 feedCreate: done|SWARM_0_4 feedUpdate: done' && swarm.posts('/feeds').length === 1 && swarm.posts('/soc/').length === 1 && await nobodyAsked())

      // ---- 6. Manual asks about the same folder again: Auto remembered no answer ----
      check('the person puts the agent back in Manual', await setMode('manual') === 'manual')
      const announceAgain = await sendTask(journey, panel, [
        planOf('pm2', [{ code: 'IPFS_0_2', function: 'provide', why: IPFS_WHY }]),
        callStep('i4', 'IPFS_0_2__provide', { cid: kept.cid }, 'Announcing the clean site again.'),
        finalStep('I did not announce it again.')
      ], 'Announce the clean site again', [{ kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'question', press: 'Not now' }])
      const askedAgain = questionOf(announceAgain.sheets[2])
      check(`and asks "${TITLE}" for the folder Auto announced, with its address in the short form, because Auto kept no yes (${JSON.stringify([askedAgain.title, askedAgain.facts])})`,
        askedAgain.title === TITLE && askedAgain.facts.includes(`Address: ${shortAddress(kept.cid)}`) && provides(kept.cid) === 1)

      // ---- 7. the report counts what Auto answered by fixed words, and says nothing of the websites, the folders or the token ----
      const reported = await reportedAgent(app, run.chrome)
      const asks = (reported as unknown as { asks?: Asks }).asks
      check(`Auto answered one website read and the four calls the standards mark, the announce, the upload, the making of the feed and its update, each by a fixed word (${JSON.stringify(asks?.autoAnswers)})`,
        Object.entries(asks?.autoAnswers ?? {}).sort().join('|') === 'confirmed-call,4|website-read,1' && Object.keys(asks?.autoAnswers ?? {}).every((word) => (AUTO_ANSWERS as readonly string[]).includes(word)))
      // The report already lists the websites the page reader read, by origin and count, as its own record of reads; what these counts add is a few words and numbers.
      const preview = await reportPreview(app)
      const wordsOf = JSON.stringify(asks)
      const leaked = [kept.cid, NAME, FOLDER, OTHER_REFERENCE, FEED, 'Plain text page'].filter((words) => preview.includes(words))
      const addressed = [HOST_A, HOST_B, HOST_C, kept.cid, OTHER_REFERENCE, FEED, '/plain'].filter((words) => wordsOf.includes(words))
      check(`the report holds no content id, name, label, reference, token or word of a page (${JSON.stringify(leaked)}), and the counts of what Auto answered hold no address (${JSON.stringify(addressed)})`, preview !== '' && leaked.length === 0 && addressed.length === 0)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await journey?.close()
      await pages?.close()
    }
  })
}, TEST_TIMEOUT_MS)
