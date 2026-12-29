// What an AI agent may read without asking, from the real shell: the agent that comes with the browser, over the scripted models, a fixture IPFS node and
// fixture websites. The address a page ended at and a link in the text of a page it read are read with no question beyond the website's own, whatever the
// spelling of the host or a fragment; an address the person wrote to the agent asks once, since only the agent knows what was typed; an address the model
// composed asks the person with the address in full and who receives it, sends nothing before the answer, and a refusal reaches the model as the words every
// refused call has; Allow once reads that address and no other; a content id asks the same; and the bug report counts the questions by how they ended and
// never says an address.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ai-agent-reads.test.ts
import { afterAll, expect, it } from 'vitest'
import { AGENT_NAME } from '../../src/packages/agent/integration/declaration.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, panelFits, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'
import { reportedAgent } from './ai-agent-panel-support.js'
import { launchReading, pathsAt, reportPreview } from './agent-reads-support.js'
import type { ReadingRun } from './agent-reads-support.js'
import { say } from '../../src/packages/agent/e2e/builtin-agent-support.js'
import { NOTE, callStep, newCard } from '../../src/packages/agent/e2e/builtin-agent-codes-support.js'
import { cardsOf, finalStep, queueScripts, startAgent } from '../../src/packages/agent/e2e/builtin-agent-task-support.js'
import { modelWhen } from './model-support.js'
import { HOST_A } from './web-fetch-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Each check is also printed as it is made, so a step that throws later still leaves the verdicts before it. */
const printing = (record: (name: string, pass: boolean, detail?: string) => void) => (name: string, pass: boolean, detail?: string): void => {
  console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
  record(name, pass, detail)
}

const FETCH = 'WEB_FETCH_0_1__fetchText'
const REFUSED_CARD = 'WEB_FETCH_0_1 fetchText: declined refused: the person did not allow it'
const REFUSED_WORDS = 'The call was refused: the person did not allow it'

it('[app:ai-agent-reads-what-the-browser-showed-it-with-no-question] [app:ai-agent-asks-before-reading-an-address-it-composed] [app:ai-agent-address-questions-reach-the-report-as-counts] an address a page showed is read with no question and one the person wrote asks once, one the model composed asks with the address in full and a refusal sends nothing, Allow once reads that address only, a content id composed asks the same, and the report counts them and never says an address', async () => {
  await runPhase('ai-agent-reads', async (record) => {
    const check = printing(record)
    let launched: ReadingRun | undefined
    try {
      launched = await launchReading()
      const { run, node, docs, pages } = launched
      const app = run.app
      await stubNativeDialogs(app)
      const panel = await startAgent(run)
      const urlA = (path: string): string => pages.url(HOST_A, path)
      const hitsA = (): string[] => pathsAt(pages, HOST_A)
      const lastRequestOf = async (number: number): Promise<string> => (await modelWhen(run, 'a', (state) => state.requests.length >= number)).requests[number - 1]?.lastFull ?? ''
      const calls = (card: Awaited<ReturnType<typeof newCard>>): string[] => card?.steps.flatMap((step) => step.calls) ?? []

      // ---- 1. the person's words ask once; then a link of the page and the same address spelled another way are read with the website's own question and no other ----
      const article = urlA('/article')
      const respelled = `${article.replace(HOST_A, HOST_A.toUpperCase())}#top`
      await run.reset()
      await queueScripts(run, [
        callStep('p-1', FETCH, { url: article }, 'Reading the page.'),
        callStep('p-2', FETCH, { url: urlA('/next') }, 'Following its link.'),
        callStep('p-3', FETCH, { url: respelled }, 'Reading the page again.'),
        finalStep('All three are read.')
      ])
      let cards = (await cardsOf(panel)).length
      await say(panel, `Please read ${article} and follow the link on it`)
      const typed = await waitQuestion(app)
      await typed.waitForSelector('.q:not(.arming)')
      const typedSaid = await readQuestion(typed)
      check(`the address the person wrote is asked about, in full (${JSON.stringify([typedSaid.title, typedSaid.detail])})`, typedSaid.title === 'Read this address?' && typedSaid.detail === article)
      check('and nothing is sent while it is open', hitsA().length === 0)
      await answerQuestion(app, 'Allow once')
      const website = await waitQuestion(app)
      const firstSaid = await readQuestion(website)
      check(`the first read of the website is the website's own question, with the address (${JSON.stringify([firstSaid.title, firstSaid.detail])})`, firstSaid.title === 'Read a web page?' && firstSaid.detail === article)
      await answerQuestion(app, 'Allow')
      const shown = await newCard(panel, cards, 'done')
      check(`the task is done in four steps, each read done (${JSON.stringify(calls(shown))})`, shown?.heading === 'Done in 4 steps' && calls(shown).join('|') === `WEB_FETCH_0_1 fetchText: done|WEB_FETCH_0_1 fetchText: done|WEB_FETCH_0_1 fetchText: done`)
      check(`the person's address, the link of its text and the same address spelled with a capital host and a fragment were all read (${JSON.stringify(hitsA())})`, hitsA().join() === '/article,/next,/article')
      check('with no question about an address', await questionGone(app))

      // ---- 2. an address the model composed: asked in full before anything is sent, a refusal is the call's refusal ----
      const composed = `${urlA('/plain')}?d=${'what-the-agent-had-read-before-'.repeat(10)}`
      await run.reset()
      await queueScripts(run, [callStep('c-1', FETCH, { url: composed }, 'Reading another page.'), finalStep('I did not read it.')])
      cards = (await cardsOf(panel)).length
      await say(panel, 'Look at the other page too')
      const asked = await waitQuestion(app)
      await asked.waitForSelector('.q:not(.arming)')
      const said = await readQuestion(asked)
      check(`the question names the agent and says the browser cannot tell who wrote the address (${JSON.stringify([said.title, said.message])})`, said.title === 'Read this address?' && said.message.startsWith(`${AGENT_NAME} from `) && said.message.includes('cannot tell whether you typed it') && !said.message.includes('comes with Orivon'))
      check('and who receives it', said.message.includes(`https://${HOST_A}:${String(pages.port)}`))
      check(`shows the address in full, query and all, uncut (${said.detail.length} characters)`, said.detail === composed)
      check(`with Refuse on the left and the guarded Allow once on the right (${JSON.stringify(said.buttons)})`, said.buttons.join() === 'Refuse,Allow once')
      const fit = await panelFits(asked)
      check(`and the question sits inside its view, uncut and unscrolled (${fit.detail})`, fit.fits)
      await delay(ABSENCE_SETTLE_MS)
      check('nothing is sent while the question is open', !hitsA().includes(new URL(composed).pathname + new URL(composed).search))
      await answerQuestion(app, 'Refuse')
      const refused = await newCard(panel, cards, 'done')
      check(`the refusal is the call's ordinary refusal and the task goes on (${JSON.stringify([refused?.heading, calls(refused)])})`, refused?.heading === 'Nothing done after 2 steps: you said no' && calls(refused).join() === REFUSED_CARD)
      const afterRefusal = await lastRequestOf(2)
      check(`the model read only the fixed words of a refused call (${afterRefusal.slice(0, 160)})`, afterRefusal.startsWith('UNTRUSTED DATA.') && afterRefusal.includes(REFUSED_WORDS) && !afterRefusal.includes('d=what-the-agent'))
      await delay(ABSENCE_SETTLE_MS)
      check('and the website was asked for nothing', hitsA().join() === '/article,/next,/article' && await questionGone(app))

      // ---- 3. Allow once reads that address and lets no other through: the page's answer then names the address it ended at, so a read of it again is not asked about, and another address is ----
      const once = `${urlA('/plain')}?d=once`
      const other = `${urlA('/plain')}?d=another`
      await run.reset()
      await queueScripts(run, [callStep('o-1', FETCH, { url: once }, 'Reading it.'), callStep('o-2', FETCH, { url: once }, 'Reading it again.'), callStep('o-3', FETCH, { url: other }, 'Reading another.'), finalStep('Done.')])
      cards = (await cardsOf(panel)).length
      await say(panel, 'Try that page with a short note')
      const onceAsk = await waitQuestion(app)
      const onceSaid = await readQuestion(onceAsk)
      check(`the question shows the address (${onceSaid.detail})`, onceSaid.detail === once)
      await answerQuestion(app, 'Allow once')
      const otherAsk = await waitQuestion(app)
      const otherSaid = await readQuestion(otherAsk)
      check(`the page was read once the person allowed it, and the next question is about the other address and not the same one (${otherSaid.detail})`, hitsA().filter((path) => path === '/plain?d=once').length === 2 && otherSaid.detail === other)
      await answerQuestion(app, 'Refuse')
      const onceDone = await newCard(panel, cards, 'done')
      check(`the first two reads are done and the third refused (${JSON.stringify(calls(onceDone))})`, calls(onceDone).join('|') === `WEB_FETCH_0_1 fetchText: done|WEB_FETCH_0_1 fetchText: done|${REFUSED_CARD}`)
      check('and the website was never asked for the other address', !hitsA().includes('/plain?d=another'))

      // ---- 4. a content id: asked when the model composed it, and asked when the person wrote it ----
      const requests = node.requests.length
      await run.reset()
      await queueScripts(run, [callStep('i-1', 'IPFS_0_2__get', { cid: docs, path: 'note.txt' }, 'Reading the note.'), finalStep('The note was not read.')])
      cards = (await cardsOf(panel)).length
      await say(panel, 'Read the note')
      const ipfs = await waitQuestion(app)
      await ipfs.waitForSelector('.q:not(.arming)')
      const ipfsSaid = await readQuestion(ipfs)
      check(`the question is about IPFS and shows the content id and the path in full (${JSON.stringify([ipfsSaid.title, ipfsSaid.detail])})`, ipfsSaid.title === 'Fetch this from the IPFS network?' && ipfsSaid.detail === `ipfs://${docs}/note.txt` && ipfsSaid.message.includes('the IPFS network'))
      await delay(ABSENCE_SETTLE_MS)
      check('and the node is asked nothing while it is open', node.requests.length === requests)
      await answerQuestion(app, 'Refuse')
      const noteRefused = await newCard(panel, cards, 'done')
      check(`the refusal is the call's refusal (${JSON.stringify(calls(noteRefused))})`, calls(noteRefused).join() === 'IPFS_0_2 get: declined refused: the person did not allow it' && node.requests.length === requests)
      await run.reset()
      await queueScripts(run, [callStep('i-2', 'IPFS_0_2__get', { cid: docs, path: 'note.txt' }, 'Reading the note.'), finalStep('The note is read.')])
      cards = (await cardsOf(panel)).length
      await say(panel, `Read the note at ipfs://${docs}/note.txt`)
      const written = await waitQuestion(app)
      await written.waitForSelector('.q:not(.arming)')
      check('a content id the person wrote is asked about too', (await readQuestion(written)).detail === `ipfs://${docs}/note.txt`)
      await answerQuestion(app, 'Allow once')
      const noteRead = await newCard(panel, cards, 'done')
      check(`and read once allowed (${JSON.stringify(calls(noteRead))})`, calls(noteRead).join() === 'IPFS_0_2 get: done' && await questionGone(app))
      check('and the model was given the note', (await lastRequestOf(2)).includes(NOTE))

      // ---- 5. the report counts the questions by how they ended and the kind of read, and says no address ----
      let reported = await reportedAgent(app, run.chrome)
      await waitFor(async () => { reported = await reportedAgent(app, run.chrome); return reported.asks?.read.declined['page'] === 2 }, 30_000)
      const read = reported.asks?.read
      check(`the report counts six questions: three allowed and three refused (${JSON.stringify(read)})`,
        JSON.stringify(read?.accepted) === JSON.stringify({ page: 2, ipfs: 1 }) && JSON.stringify(read?.declined) === JSON.stringify({ page: 2, ipfs: 1 }) && Object.keys(read?.closed ?? {}).length === 0)
      const preview = await reportPreview(app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()))
      const leaked = [composed, once, other, docs, 'what-the-agent', 'note.txt', '/plain', '/article', '/next'].filter((words) => preview.includes(words))
      check(`and says no address, no path, no content id and no word of the model (${JSON.stringify(leaked)})`, preview !== '' && leaked.length === 0)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await launched?.close()
    }
  })
}, TEST_TIMEOUT_MS)
