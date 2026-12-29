// What the browser asks before an AI agent writes, in each mode the person can put it in: a fixture agent (not the built-in one) granted the read and
// store groups of IPFS_0_1 acts through its host against a fixture that stands in for the IPFS node, and the mode is set the way the browser's own
// code sets it. Edit automatically lets a call that stays on this computer go and still asks for one that leaves it; Plan refuses every write at once
// and ends with a card of three presses, which accepts the plan and moves the agent in the same press; Auto asks the agent's questions of no one. The
// mode is kept in the profile, a site's own calls keep the rule they have in every mode, and the report states each agent's mode and what each mode answered.
// The Account's and the payment's own sheets, which no mode removes, are proven where a wallet is (the picker's spec).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ai-agent-modes.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import * as raw from 'multiformats/codecs/raw'
import { sha256 } from 'multiformats/hashes/sha2'
import type { ElectronApplication, Page } from 'playwright'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { confirmGone, pressConfirm, pressReject, waitConfirm } from '../support/confirm-support.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { launchPhase, ownedByPublisher, profileOf } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { agentSiteFiles } from '../apps/integrations/agent-fixture/site.mjs'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { actAs, hosting, planCard, unasked } from './ai-agent-floors-support.js'
import type { ActReport, Job } from './ai-agent-floors-support.js'
import { reportedAgent } from './ai-agent-panel-support.js'
import { addFrom, installedOutcomes, storedSetting } from './ai-agent-support.js'
import { holdsAgentWords } from './agent-leak-words-support.js'
import { bytesOf, openSite, runCode } from './code-support.js'

const SITE = 'agentmodes.eth'
const ORIGIN = `https://${SITE}`
const NAME = 'Moded agent'
const PRINCIPAL = integrationPrincipal(ORIGIN, 'actor') ?? ''
const CODE = 'IPFS_0_1'
const NOTE = 'a note the agent keeps for the person'
const WHY = 'Keep the note the person asked for.'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 4 + 600_000
const EDITS_MESSAGE = 'These are the steps it plans. You are asked again before each step marked as asking you each time. The others go ahead without asking, because you chose Edit automatically. The agent\'s reasons below are its own words, not the browser\'s.'
const PLAN_BUTTONS = ['Keep planning', 'Go ahead, ask each change', 'Go ahead, edit automatically']

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const cidOf = async (bytes: Uint8Array): Promise<string> => CID.createV1(raw.code, await sha256.digest(bytes)).toString()
const act = async (app: ElectronApplication, job: Job): Promise<ActReport> => await actAs(app, PRINCIPAL, job)
const denied = (report: ActReport, index = 0): boolean => report.calls[index]?.ok === false && (report.calls[index] as { code: string }).code === 'denied'
const ok = (report: ActReport, index = 0): boolean => report.calls[index]?.ok === true

it('[app:ai-agent-modes-answer-the-agents-questions-as-the-person-chose] [app:ai-agent-modes-reach-the-report-as-fixed-words-and-counts] a fixture agent in Edit automatically goes ahead with a call that stays on this computer and is asked for one that leaves it, in Plan every write is refused until a card of three presses accepts the plan and moves it, in Auto nothing of its own is asked, the mode is kept in the profile and a site keeps its rule, and the report states each mode', async () => {
  await runPhase('ai-agent-modes', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    let node: Awaited<ReturnType<typeof startFixtureGateway>> | undefined
    try {
      const tree = await withDeclaredTree(agentSiteFiles({ appId: 'agent.modes.example', agentId: 'actor', agentName: NAME, acting: true }))
      node = await startFixtureGateway({ docs: { 'index.html': '<!doctype html><title>docs</title>', 'note.txt': NOTE }, f: tree }, { features: 'add,pin' })
      rig = await startRig({ f: tree }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'f' }, owners: ownedByPublisher(SITE), env: { ORIVON_TEST_IPFS_NODE: node.url, ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500' } })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      const bytes = Buffer.from(NOTE)
      const noteCid = await cidOf(bytes)
      const docs = node.roots['docs']!
      const add = { code: CODE, fn: 'add', args: [bytesOf(bytes), 'note.txt'] }
      const pin = { code: CODE, fn: 'pin', args: [noteCid] }
      const addPlan = { code: CODE, fn: 'add', why: WHY }
      const pinPlan = { code: CODE, fn: 'pin', why: WHY }
      const addRequests = (): number => node!.requests.filter((request) => request.startsWith('/orivon/add')).length
      const pinRequests = (): number => node!.requests.filter((request) => request.startsWith('/orivon/pin/')).length
      const setMode = async (mode: string): Promise<string> => (await hosting<{ ok: boolean, mode: string }>(app!, 'setAgentMode', PRINCIPAL, mode)).mode
      /** What the profile holds of the modes, read from the file the store keeps. */
      const kept = (): unknown => {
        const file = join(userData, 'agent-modes.json')
        return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { agents: unknown }).agents : undefined
      }

      // ---- 1. the agent is added and its host runs; it starts in Manual, with nothing kept for it ----
      await addFrom(app, ORIGIN)
      await answerQuestion(app, 'Add to browser')
      await answerQuestion(app, 'Replace')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)
      check('the switch is on once the agent is added', await waitFor(() => storedSetting(userData, 'ai.agent') === true, 20_000))
      const started = await hosting<{ ok: boolean }>(app, 'start', PRINCIPAL)
      check(`its host starts (${JSON.stringify(started)})`, started.ok)
      check(`the agent is in Manual and the profile keeps no mode for it (${JSON.stringify(kept())})`, await setMode('manual') === 'manual' && (kept() === undefined || JSON.stringify(kept()) === '[]'))
      check('a mode that is none of the four, and a principal that is no agent, change nothing', await setMode('bypass') === 'manual' && (await hosting<{ ok: boolean }>(app, 'setAgentMode', ORIGIN, 'auto')).ok === false)

      // ---- 2. Edit automatically: a write that stays on this computer goes with no card and no sheet ----
      check('Edit automatically is accepted for the agent', await setMode('edits') === 'edits')
      const local = await unasked(act(app, { plan: [addPlan], calls: [add] }))
      check(`a plan whose step stays on this computer draws no card, and its add goes with no sheet (${JSON.stringify(local.value)})`, local.done && local.value?.plan === 'accepted' && ok(local.value, 0) && await questionGone(app) && await confirmGone(app) && addRequests() === 1)
      const keptAgain = await unasked(act(app, { calls: [add] }))
      check('an add outside any plan goes the same way', keptAgain.done && keptAgain.value !== undefined && ok(keptAgain.value) && addRequests() === 2 && await questionGone(app) && await confirmGone(app))

      // ---- 3. Edit automatically: a call that leaves this computer still asks, as a call outside the plan, then its sheet ----
      const pinning = act(app, { calls: [pin] })
      const outside = await planCard(app)
      check(`a pin asks for a card first (${JSON.stringify(outside.title)}) with its two presses (${JSON.stringify(outside.buttons)})`, outside.title === `${NAME} wants to do something outside its plan` && outside.buttons.join() === 'Not now,Go ahead')
      await answerQuestion(app, 'Go ahead')
      const pinSheet = await waitConfirm(app)
      await pressConfirm(pinSheet)
      const pinned = await pinning
      check(`and the call is made once the person pressed (${JSON.stringify(pinned.calls)})`, ok(pinned) && pinRequests() === 1)
      const mixed = act(app, { plan: [addPlan, pinPlan] })
      const worded = await planCard(app)
      check(`a plan with a step that asks says so in words for this mode, the step that goes ahead not marked as asking (${JSON.stringify([worded.message, worded.detail])})`,
        worded.message === EDITS_MESSAGE && /\(add\)\n/.test(worded.detail) && worded.detail.includes('(pin), asks you each time') && worded.facts.join('|') === `Agent: ${NAME} from ${SITE}|Steps: 2, and 1 of them asks you each time`)
      await answerQuestion(app, 'Not now')
      check('and Not now reaches the agent as denied', (await mixed).plan === 'denied')

      // ---- 4. Plan: every write is refused at once with no question, and a read still goes ----
      check('Plan is accepted for the agent', await setMode('plan') === 'plan')
      const addsBefore = addRequests()
      const refused = await unasked(act(app, { calls: [add] }))
      check(`an add is refused as denied with no card and no sheet (${JSON.stringify(refused.value?.calls)})`, refused.done && refused.value !== undefined && denied(refused.value) && await questionGone(app) && await confirmGone(app) && addRequests() === addsBefore)
      const pinsBefore = pinRequests()
      const refusedPin = await unasked(act(app, { calls: [pin] }))
      check('a pin the same', refusedPin.done && refusedPin.value !== undefined && denied(refusedPin.value) && pinRequests() === pinsBefore && await questionGone(app))
      const read = await unasked(act(app, { calls: [{ code: CODE, fn: 'get', args: [noteCid] }] }))
      check('a read of a content id the browser gave the agent goes on, as in every mode', read.done && read.value !== undefined && ok(read.value) && await questionGone(app) && await confirmGone(app))

      // ---- 5. Plan: the card has three presses; Keep planning ends the plan as denied and the agent stays in Plan ----
      const keepPlanning = act(app, { plan: [addPlan, pinPlan] })
      const planning = await planCard(app)
      check(`the plan is a card with the way out first and the two Go aheads (${JSON.stringify(planning.buttons)})`, planning.buttons.join() === PLAN_BUTTONS.join())
      check(`it says nothing it changes has happened, and what each Go ahead leaves (${JSON.stringify(planning.message)})`, planning.message.includes('Until you answer, the browser refuses every call that would change something') && planning.message.includes('Go ahead, edit automatically also lets the steps that stay on this computer go without asking'))
      check(`and marks the step that stays on this computer (${JSON.stringify(planning.detail)})`, planning.detail.includes('(add), asks you each time, stays on this computer') && !planning.detail.includes('(pin), asks you each time, stays'))
      await answerQuestion(app, 'Keep planning')
      check('Keep planning reaches the agent as denied, and the profile still holds the agent in Plan', (await keepPlanning).plan === 'denied' && JSON.stringify(kept()) === JSON.stringify([{ principal: PRINCIPAL, mode: 'plan', autoAccepted: false }]))

      // ---- 6. Plan: Go ahead, edit automatically accepts the plan and moves the agent to Edit automatically, in the same press ----
      const toEdits = act(app, { plan: [addPlan], calls: [add] })
      await planCard(app)
      await answerQuestion(app, 'Go ahead, edit automatically')
      const went = await unasked(toEdits)
      check(`the plan is accepted and the add that follows goes with no sheet (${JSON.stringify(went.value)})`, went.done && went.value?.plan === 'accepted' && went.value !== undefined && ok(went.value, 0) && await confirmGone(app) && addRequests() === addsBefore + 1)
      check(`the agent is in Edit automatically now, kept in the profile (${JSON.stringify(kept())})`, JSON.stringify(kept()) === JSON.stringify([{ principal: PRINCIPAL, mode: 'edits', autoAccepted: false }]))

      // ---- 7. Plan: Go ahead, ask each change moves the agent to Manual: the call asks its sheet again ----
      await setMode('plan')
      const toManual = act(app, { plan: [addPlan], calls: [add] })
      await planCard(app)
      await answerQuestion(app, 'Go ahead, ask each change')
      const sheet = await waitConfirm(app)
      await pressReject(sheet)
      const rejected = await toManual
      check(`the plan is accepted, the add asks its sheet and Reject reaches the agent as denied (${JSON.stringify(rejected)})`, rejected.plan === 'accepted' && denied(rejected) && addRequests() === addsBefore + 1)
      check(`the agent is in Manual again and the profile keeps nothing for it (${JSON.stringify(kept())})`, JSON.stringify(kept()) === '[]')

      // ---- 8. Auto: no card, no sheet, no question about an address the agent composed ----
      check('Auto is accepted for the agent', await setMode('auto') === 'auto')
      const pinsAuto = pinRequests()
      const auto = await unasked(act(app, { plan: [pinPlan], calls: [pin] }))
      check(`a plan with a step that leaves this computer draws no card, and its pin goes with no sheet (${JSON.stringify(auto.value)})`, auto.done && auto.value?.plan === 'accepted' && auto.value !== undefined && ok(auto.value, 0) && pinRequests() === pinsAuto + 1 && await questionGone(app) && await confirmGone(app))
      const composed = await unasked(act(app, { calls: [{ code: CODE, fn: 'get', args: [docs, 'note.txt'] }] }))
      check(`a read of a content id the agent was never shown goes with no question (${JSON.stringify(composed.value?.calls)})`, composed.done && composed.value !== undefined && ok(composed.value) && await questionGone(app) && await confirmGone(app))
      check(`the profile keeps Auto for the agent (${JSON.stringify(kept())})`, JSON.stringify(kept()) === JSON.stringify([{ principal: PRINCIPAL, mode: 'auto', autoAccepted: false }]))

      // ---- 9. a site calling the same group keeps the rule it has, whatever mode the agent is in ----
      await setMode('plan')
      const { site, view } = await openSite(app, chrome, 'modes-site', [{ code: CODE, groups: ['read', 'store'] }])
      try {
        const siteBytes = Buffer.from('a site keeps this in every mode')
        const siteAdd = await runCode(site, view, CODE, [{ fn: 'add', args: [bytesOf(siteBytes), 'site.txt'] }])
        check(`a site's add is answered with no question while the agent is in Plan (${JSON.stringify(siteAdd.steps)})`, JSON.stringify(siteAdd.steps) === JSON.stringify([{ ok: true, value: { cid: await cidOf(siteBytes) } }]) && await questionGone(app) && await confirmGone(app))
      } finally {
        await site.close()
      }

      // ---- 10. the report states each agent's mode and what each mode answered, and nothing of the calls ----
      await setMode('auto')
      const reported = await reportedAgent(app, chrome)
      const stated = reported as unknown as { modes?: Array<{ id: string, mode: string }>, asks?: { byMode?: Record<string, { went: Record<string, number>, refused: Record<string, number> }>, read?: { went?: Record<string, number> } } }
      const statedModes = [...(stated.modes ?? [])].sort((a, b) => a.id.localeCompare(b.id))
      check(`the report states each agent's mode by its declaration id: the fixture's, and the built-in agent's, which the person never changed (${JSON.stringify(statedModes)})`, JSON.stringify(statedModes) === JSON.stringify([{ id: 'actor', mode: 'auto' }, { id: 'agent', mode: 'manual' }]))
      const byMode = stated.asks?.byMode
      check(`Edit automatically answered its adds and nothing refused (${JSON.stringify(byMode?.['edits'])})`, byMode?.['edits']?.went['write'] !== undefined && byMode['edits'].went['write'] >= 2 && Object.keys(byMode['edits'].refused).length === 0)
      check(`Plan refused two writes (${JSON.stringify(byMode?.['plan'])})`, byMode?.['plan']?.refused['write'] !== undefined && byMode['plan'].refused['write'] >= 2)
      check(`Auto let its plan and its pin go (${JSON.stringify(byMode?.['auto'])})`, byMode?.['auto']?.went['write'] !== undefined && byMode['auto'].went['write'] >= 2)
      check(`and the read it let go is counted by kind (${JSON.stringify(stated.asks?.read)})`, stated.asks?.read?.went?.['ipfs'] === 1)
      check('the report holds no word of the calls and no address', !holdsAgentWords(JSON.stringify(reported)))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
      await node?.close()
    }
  })
}, TEST_TIMEOUT_MS)
