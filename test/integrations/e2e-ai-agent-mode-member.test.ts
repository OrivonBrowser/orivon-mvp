// What an AI agent's page can read of the mode the person put it in: a fixture agent (not the built-in one) is handed `orivonIntegration.agent` with
// `plan` and `mode` and nothing that sets a mode; `mode()` answers the mode the browser holds for that agent as it is at the call, in each of the four,
// and a call that passes it an argument changes nothing. A plan that the person accepts with Go ahead, edit automatically in Plan moves the agent in the
// same press, and the page reads the new mode after it. The profile holds exactly what the browser's own seam set, so nothing the page did added to it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ai-agent-mode-member.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchPhase, profileOf, startRig, ownedByPublisher } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { agentSiteFiles } from '../apps/integrations/agent-fixture/site.mjs'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { actAs, hosting, planCard } from './ai-agent-floors-support.js'
import type { ActReport, Job } from './ai-agent-floors-support.js'
import { addFrom, installedOutcomes, storedSetting } from './ai-agent-support.js'

const SITE = 'agentmodemember.eth'
const ORIGIN = `https://${SITE}`
const NAME = 'Mode reading agent'
const PRINCIPAL = integrationPrincipal(ORIGIN, 'actor') ?? ''
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 4 + 600_000
const MODES = ['manual', 'edits', 'plan', 'auto'] as const
/** How long an install's questions may take to appear: the browser reads the site, plans the install and tests what it adds first, which took 7 to 20 seconds on a loaded machine. */
const INSTALL_QUESTION_MS = 90_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:ai-agent-mode-member-reads-the-persons-choice-and-sets-nothing] a fixture agent\'s page is handed mode beside plan, reads the mode the browser holds for it in each of the four and again after a plan moves it, and nothing it passes or does changes the mode', async () => {
  await runPhase('ai-agent-mode-member', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      const tree = await withDeclaredTree(agentSiteFiles({ appId: 'agent.mode.member.example', agentId: 'actor', agentName: NAME, acting: true }))
      rig = await startRig({ f: tree }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'f' }, owners: ownedByPublisher(SITE) })
      const running = app
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      const act = async (job: Job): Promise<ActReport> => await actAs(running, PRINCIPAL, job)
      const setMode = async (mode: string): Promise<string> => (await hosting<{ ok: boolean, mode: string }>(running, 'setAgentMode', PRINCIPAL, mode)).mode
      /** What the profile holds of the modes, read from the file the store keeps. */
      const kept = (): unknown => {
        const file = join(userData, 'agent-modes.json')
        return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { agents: unknown }).agents : undefined
      }

      // ---- 1. the agent is added and its host runs ----
      await addFrom(app, ORIGIN)
      await answerQuestion(app, 'Add to browser', INSTALL_QUESTION_MS)
      await answerQuestion(app, 'Replace', INSTALL_QUESTION_MS)
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)
      check('the switch is on once the agent is added', await waitFor(() => storedSetting(userData, 'ai.agent') === true, 20_000))
      const started = await hosting<{ ok: boolean }>(app, 'start', PRINCIPAL)
      check(`its host starts (${JSON.stringify(started)})`, started.ok)

      // ---- 2. the page is handed mode beside plan, and nothing that sets one ----
      const surface = await hosting<{ keys: string[], agent: string[] | null }>(app, 'surface', PRINCIPAL)
      check(`the page is handed agent beside provide, report, use and version, and agent holds mode and plan and no more (${JSON.stringify(surface)})`, surface.keys.join() === 'agent,condition,limit,onForget,provide,refusal,report,secrets,unavailable,unsent,use,version' && surface.agent?.join() === 'mode,plan')

      // ---- 3. in each of the four modes the page reads the one the browser holds for it, and an argument sets nothing ----
      for (const mode of MODES) {
        check(`the browser puts the agent in ${mode}`, await setMode(mode) === mode)
        const read = await act({ readMode: true })
        check(`the page reads ${mode}, and a call that names another mode answers the same and changes nothing (${JSON.stringify([read.modeAtStart, read.modeWithArgument, read.modeAfterArgument])})`,
          read.modeAtStart === mode && read.modeWithArgument === mode && read.modeAfterArgument === mode && read.agentMembers?.join() === 'mode,plan')
      }
      const rows = kept() as Array<{ principal?: string, mode?: string }> | undefined
      check(`the profile holds the one mode the browser last set for the one agent, and nothing the page did (${JSON.stringify(rows)})`, rows?.length === 1 && rows[0]?.principal === PRINCIPAL && rows[0].mode === 'auto')

      // ---- 4. in Plan the page's own plan, accepted with Go ahead, edit automatically, moves it in the same press; the page reads the new mode ----
      check('the browser puts the agent in Plan', await setMode('plan') === 'plan')
      const planning = act({ readMode: true, plan: [{ code: 'IPFS_0_1', fn: 'add', why: 'Keep the note the person asked for.' }] })
      const card = await planCard(app)
      check(`the plan is a card of three presses (${JSON.stringify(card.buttons)})`, card.buttons.join() === 'Keep planning,Go ahead, ask each change,Go ahead, edit automatically')
      await answerQuestion(app, 'Go ahead, edit automatically')
      const planned = await planning
      check(`the page read Plan before its plan and Edit automatically after it (${JSON.stringify([planned.modeAtStart, planned.plan, planned.modeAfterPlan])})`, planned.modeAtStart === 'plan' && planned.plan === 'accepted' && planned.modeAfterPlan === 'edits')

      // ---- 5. Keep planning leaves the mode as it was, and the page reads that ----
      check('the browser puts the agent in Plan again', await setMode('plan') === 'plan')
      const keeping = act({ readMode: true, plan: [{ code: 'IPFS_0_1', fn: 'add', why: 'Keep the note the person asked for.' }] })
      await planCard(app)
      await answerQuestion(app, 'Keep planning')
      const stayed = await keeping
      check(`the page read Plan before and after, and its plan was refused as denied (${JSON.stringify([stayed.modeAtStart, stayed.plan, stayed.modeAfterPlan])})`, stayed.modeAtStart === 'plan' && stayed.plan === 'denied' && stayed.modeAfterPlan === 'plan')
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
