// What the browser asks the person before an AI agent writes: a fixture agent (not the built-in one) granted the read and store groups of
// IPFS_0_1 declares its plan and makes calls through its host, against a fixture that stands in for the IPFS node. The plan is a card the browser
// draws (Go ahead, Not now); each write is then a confirmation sheet with the decoder's facts and, apart under a caption that says so, the reason
// the agent gave. Not now and Reject reach the agent as `denied`, a call outside the accepted plan draws a new card first, a read of a content id the browser gave the agent is not asked
// about and one it composed is, and a site that calls the same group keeps the rule it has. The bug report counts the questions by outcome and section.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ai-agent-floors.test.ts
import { afterAll, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import * as raw from 'multiformats/codecs/raw'
import { sha256 } from 'multiformats/hashes/sha2'
import type { ElectronApplication, Page } from 'playwright'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import type { IntegrationHostSeam } from '../../src/main/dev/dev-integration-install.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { delay, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, profileOf } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { agentSiteFiles } from '../apps/integrations/agent-fixture/site.mjs'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { reportedAgent } from './ai-agent-panel-support.js'
import { addFrom, installedOutcomes, storedSetting } from './ai-agent-support.js'
import { holdsAgentWords } from './agent-leak-words-support.js'
import { bytesOf, openSite, runCode, textOf } from './code-support.js'

const SITE = 'agentfloor.eth'
const ORIGIN = `https://${SITE}`
const NAME = 'Acting agent'
const PRINCIPAL = integrationPrincipal(ORIGIN, 'actor') ?? ''
const CODE = 'IPFS_0_1'
const NOTE = 'a note the agent keeps for the person'
const WHY = 'Keep the note the person asked for.'
const PLAN_MESSAGE = 'These are the steps it plans. You are asked again before each step that changes something. The agent\'s reasons below are its own words, not the browser\'s.'
const CHANGED_MESSAGE = 'This call is not in the plan you accepted. Go ahead adds it, and you are asked again before it happens. The agent\'s reasons below are its own words, not the browser\'s.'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 4 + 600_000
/** The longest a step that must not ask anything is waited for. */
const NO_QUESTION_MS = 20_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface ActReport { readonly members: string[], readonly plan: string | null, readonly calls: Array<{ ok: true, value: unknown } | { ok: false, code: string }> }
interface Job { readonly plan?: ReadonlyArray<{ code: string, fn: string, why: string }>, readonly calls?: ReadonlyArray<{ code: string, fn: string, args?: readonly unknown[] }> }

const cidOf = async (bytes: Uint8Array): Promise<string> => CID.createV1(raw.code, await sha256.digest(bytes)).toString()

async function hosting<T> (app: ElectronApplication, method: keyof IntegrationHostSeam, ...args: unknown[]): Promise<T> {
  return await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevIntegrationHosting?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevIntegrationHosting
    if (found === undefined) throw new Error('the integration hosting seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as T
}

/** The agent's page acts: declares the plan when it has one and makes each call, reporting how each ended. It returns when all have, which is after the person has answered. */
const act = async (app: ElectronApplication, job: Job): Promise<ActReport> => await hosting<ActReport>(app, 'call', PRINCIPAL, 'act', job)

/** The agent's reason on the sheet, and the caption over it. */
async function agentBox (sheet: Page): Promise<{ caption: string, words: string }> {
  return await sheet.evaluate(() => ({
    caption: (document.querySelector('.cs-agent .cs-payload-caption, .cs-agent > :first-child')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    words: (document.querySelector('.cs-agent-words')?.textContent ?? '').replace(/\s+/g, ' ').trim()
  }))
}

/** Waits for the plan card and says what it showed; the caller presses. */
async function planCard (app: ElectronApplication): Promise<{ page: Page, title: string, detail: string, buttons: string[], message: string, facts: string[] }> {
  const page = await waitQuestion(app)
  await page.waitForSelector('.q:not(.arming)')
  const said = await readQuestion(page)
  return { page, title: said.title, detail: said.detail, buttons: said.buttons, message: said.message, facts: said.facts }
}

/** A step that must be answered with no question at all: it resolves, and nothing was left on screen. */
async function unasked<T> (app: ElectronApplication, work: Promise<T>): Promise<{ done: boolean, value: T | undefined }> {
  const settled = await Promise.race([work.then((value) => ({ done: true as const, value })), delay(NO_QUESTION_MS).then(() => ({ done: false as const, value: undefined }))])
  return { done: settled.done, value: settled.value as T | undefined }
}

it('[app:ai-agent-write-needs-a-plan-card-then-the-persons-press] [app:ai-agent-call-outside-its-plan-draws-a-new-card] [app:ai-agent-read-calls-are-not-asked-about] [app:ai-agent-plan-member-is-the-agents-alone] [app:ai-agent-floors-leave-a-sites-calls-alone] [app:ai-agent-asks-reach-the-report-as-counts] a fixture agent declares its plan on a card, each write it makes is a sheet with the facts and its own words apart, a no reaches it as denied, a call outside the plan draws a new card, a read of an address it was shown asks nothing and one it composed asks, a site keeps its rule, and the report counts the questions', async () => {
  await runPhase('ai-agent-floors', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    let node: Awaited<ReturnType<typeof startFixtureGateway>> | undefined
    try {
      // The browser reads the site through the node (the test build's one node), so the node holds the same files the rig serves.
      const tree = await withDeclaredTree(agentSiteFiles({ appId: 'agent.floor.example', agentId: 'actor', agentName: NAME, acting: true }))
      node = await startFixtureGateway({ docs: { 'index.html': '<!doctype html><title>docs</title>', 'note.txt': NOTE }, f: tree }, { features: 'add,pin' })
      rig = await startRig({ f: tree }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'f' }, env: { ORIVON_TEST_IPFS_NODE: node.url, ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500' } })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      const bytes = Buffer.from(NOTE)
      const noteCid = await cidOf(bytes)
      const docs = node.roots['docs']!
      const add = { code: CODE, fn: 'add', args: [bytesOf(bytes), 'note.txt'] }
      const addPlan = { code: CODE, fn: 'add', why: WHY }
      const addRequests = (): number => node!.requests.filter((request) => request.startsWith('/orivon/add')).length
      const pinRequests = (): number => node!.requests.filter((request) => request.startsWith('/orivon/pin/')).length

      // ---- 1. the agent is added and in use, its host starts, and only it is handed agent.plan ----
      await addFrom(app, ORIGIN)
      await answerQuestion(app, 'Add to browser')
      await answerQuestion(app, 'Replace')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)
      check('the switch is on once the agent is added', await waitFor(() => storedSetting(userData, 'ai.agent') === true, 20_000))
      const started = await hosting<{ ok: boolean }>(app, 'start', PRINCIPAL)
      check(`its host starts (${JSON.stringify(started)})`, started.ok)
      const surface = await hosting<{ keys: string[] }>(app, 'surface', PRINCIPAL)
      check(`its page is handed agent beside provide, use and version (${JSON.stringify(surface)})`, surface.keys.join() === 'agent,provide,use,version')

      // ---- 2. a plan the person declines: Not now reaches the agent as denied, and nothing was written ----
      const declinedPlan = act(app, { plan: [addPlan] })
      const first = await planCard(app)
      check(`the plan is a card that names the agent and the step in the group's own words (${JSON.stringify([first.title, first.detail])})`,
        first.title === `${NAME} plans these steps` && first.detail.includes('Keep files on this computer through IPFS (add), asks you each time'))
      check('and shows the agent\'s reason as the agent\'s words', first.detail.includes(`The agent says: "${WHY}"`) && first.message.includes('its own words, not the browser\'s'))
      check(`the message says what the card is and names no agent, and the facts name the agent once and count the steps in words (${JSON.stringify([first.message, first.facts])})`,
        first.message === PLAN_MESSAGE && first.facts.join('|') === `Agent: ${NAME}|Steps: 1, and it asks you each time`)
      check(`with Not now first and Go ahead second (${JSON.stringify(first.buttons)})`, first.buttons.join() === 'Not now,Go ahead')
      await answerQuestion(app, 'Not now')
      const declined = await declinedPlan
      check(`Not now reaches the agent as denied (${JSON.stringify(declined.plan)})`, declined.plan === 'denied')

      // ---- 3. a write with no accepted plan draws the card for a changed plan; Not now refuses the call ----
      const unplanned = act(app, { calls: [add] })
      const changed = await planCard(app)
      check(`the card says the call is outside the plan (${JSON.stringify(changed.title)})`, changed.title === `${NAME} wants to do something outside its plan`)
      check(`and its message names no agent (${JSON.stringify(changed.message)})`, changed.message === CHANGED_MESSAGE)
      check('and the agent gave no reason for it', changed.detail.includes('The agent gave no reason.'))
      await answerQuestion(app, 'Not now')
      const refusedUnplanned = await unplanned
      check(`Not now refuses the call: the agent reads denied (${JSON.stringify(refusedUnplanned.calls)})`, refusedUnplanned.calls.length === 1 && refusedUnplanned.calls[0]?.ok === false && (refusedUnplanned.calls[0] as { code: string }).code === 'denied')
      check('and nothing was added to the node', addRequests() === 0)

      // ---- 4. the plan is accepted, the write is a sheet with the decoder's facts and the agent's words apart; Reject reaches the agent as denied ----
      const rejecting = act(app, { plan: [addPlan], calls: [add] })
      await planCard(app)
      await answerQuestion(app, 'Go ahead')
      const sheet = await waitConfirm(app)
      const text = await readConfirm(sheet)
      const box = await agentBox(sheet)
      check(`the sheet names the agent as the asker (${text.asker})`, text.asker.includes(`AI agent: ${NAME}`))
      check(`says what is asked in the group's words (${text.asks})`, text.asks.toLowerCase().includes('keep files on this computer through ipfs'))
      check(`shows the decoder's facts (${text.headline})`, text.headline.includes(`Keep "note.txt" (${bytes.length} bytes) on this computer (IPFS)`))
      check(`shows the agent's reason apart, under a caption that says it is the agent's (${JSON.stringify(box)})`, box.words === WHY && /AI agent says/.test(box.caption) && /not the browser/.test(box.caption))
      check(`and the line over the buttons names the button the sheet shows, Allow (${text.note}, ${text.confirm})`, text.confirm === 'Allow' && text.note === 'Only Reject and Allow here answer')
      await pressReject(sheet)
      const rejected = await rejecting
      check(`Reject reaches the agent as denied (${JSON.stringify(rejected.calls)})`, rejected.plan === 'accepted' && rejected.calls[0]?.ok === false && (rejected.calls[0] as { code: string }).code === 'denied')
      check('and nothing was added to the node', addRequests() === 0)

      // ---- 5. inside the accepted plan: no card, only the sheet; Allow lets the call through ----
      const allowing = act(app, { calls: [add] })
      const second = await waitConfirm(app)
      check('a call in the accepted plan draws no card, only its sheet', await questionGone(app))
      await pressConfirm(second)
      const allowed = await allowing
      check(`Allow lets the call through: the node holds the note and the agent has its content id (${JSON.stringify(allowed.calls)})`, allowed.calls[0]?.ok === true && JSON.stringify((allowed.calls[0] as { value: unknown }).value) === JSON.stringify({ cid: noteCid }) && addRequests() >= 1)

      // ---- 6. a call outside the accepted plan: a new card lists it beside the plan, then its own sheet, with no reason from the agent ----
      const pinning = act(app, { calls: [{ code: CODE, fn: 'pin', args: [noteCid] }] })
      const outside = await planCard(app)
      check(`a new card lists the step outside the plan beside the accepted one (${JSON.stringify(outside.detail)})`, outside.title === `${NAME} wants to do something outside its plan` && outside.detail.includes('(add)') && outside.detail.includes('(pin), asks you each time, not in the plan before'))
      await answerQuestion(app, 'Go ahead')
      const pinSheet = await waitConfirm(app)
      const pinBox = await agentBox(pinSheet)
      check(`its sheet says the agent gave no reason (${JSON.stringify(pinBox)})`, pinBox.words === 'The agent gave no reason.')
      await pressConfirm(pinSheet)
      const pinned = await pinning
      check(`and the call is made once the person pressed (${JSON.stringify(pinned.calls)})`, pinned.calls[0]?.ok === true && pinRequests() >= 1)

      // ---- 7. a read of a content id the browser gave the agent is not asked about; one the agent composed is, and Refuse reaches it as denied ----
      const reading = await unasked(app, act(app, { calls: [{ code: CODE, fn: 'get', args: [noteCid] }] }))
      check('a read of the content id the add of step 5 answered is made with no card and no sheet', reading.done && await questionGone(app) && await confirmGone(app))
      const readCall = reading.value?.calls[0]
      check(`and gives the agent the file (${JSON.stringify(readCall)})`, readCall?.ok === true && textOf((readCall as { value: unknown }).value) === NOTE)
      const requestsBefore = node.requests.length
      const composing = act(app, { calls: [{ code: CODE, fn: 'get', args: [docs, 'note.txt'] }] })
      const composedAsk = await waitQuestion(app)
      await composedAsk.waitForSelector('.q:not(.arming)')
      const composedSaid = await readQuestion(composedAsk)
      check(`a read of a content id the agent was never shown asks, with the address in full and the asker named (${JSON.stringify([composedSaid.title, composedSaid.detail])})`,
        composedSaid.title === 'Fetch this from IPFS?' && composedSaid.detail === `ipfs://${docs}/note.txt` && composedSaid.message.startsWith(`${NAME} from `) && !composedSaid.message.includes('comes with Orivon') && composedSaid.buttons.join() === 'Refuse,Allow once')
      await delay(NO_QUESTION_MS / 10)
      check('and the node is asked nothing while the question is open', node.requests.length === requestsBefore)
      await answerQuestion(app, 'Refuse')
      const composedRefused = await composing
      check(`Refuse reaches the agent as denied (${JSON.stringify(composedRefused.calls)})`, composedRefused.calls[0]?.ok === false && (composedRefused.calls[0] as { code: string }).code === 'denied' && node.requests.length === requestsBefore)

      // ---- 8. the report counts the questions by outcome and section and says nothing of the calls ----
      const reported = await reportedAgent(app, chrome)
      const asks = (reported as { asks?: { plan: Record<string, Record<string, number>>, confirm: Record<string, Record<string, number>>, read: Record<string, Record<string, number>> } }).asks
      check(`the plan cards ended two declined and two accepted, all for a write (${JSON.stringify(asks?.plan)})`, asks?.plan.declined?.['write'] === 2 && asks.plan.accepted?.['write'] === 2 && Object.keys(asks.plan.closed ?? {}).length === 0)
      check(`the sheets ended one rejected and two allowed (${JSON.stringify(asks?.confirm)})`, asks?.confirm.declined?.['write'] === 1 && asks.confirm.accepted?.['write'] === 2)
      check(`the questions about an address the agent composed are counted by kind, one refused (${JSON.stringify(asks?.read)})`, JSON.stringify(asks?.read.declined) === JSON.stringify({ ipfs: 1 }) && Object.keys(asks?.read.accepted ?? {}).length === 0)
      check('the report holds no word of the calls and no address', !holdsAgentWords(JSON.stringify(reported)))
      const report = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
      check(`the report names the agent in use as an installed one (${String(reported.type)})`, reported.type === 'installed')
      check('and says its conversation is never read, offering no task of it to include', await waitFor(async () => await report.locator('#report-agent-installed').isVisible(), 20_000) && !(await report.locator('#report-agent-task').isVisible()))

      // ---- 9. a site calling the same group keeps the rule it has: no card, no sheet ----
      const { site, view } = await openSite(app, chrome, 'floors-site', [{ code: CODE, groups: ['read', 'store'] }])
      try {
        const kept = await runCode(site, view, CODE, [{ fn: 'add', args: [bytesOf(Buffer.from('a site keeps this')), 'site.txt'] }])
        const siteCid = await cidOf(Buffer.from('a site keeps this'))
        check(`a site's add is answered with no question (${JSON.stringify(kept.steps)})`, JSON.stringify(kept.steps) === JSON.stringify([{ ok: true, value: { cid: siteCid } }]) && await questionGone(app) && await confirmGone(app))
      } finally {
        await site.close()
      }

      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
      await node?.close()
    }
  })
}, TEST_TIMEOUT_MS)
