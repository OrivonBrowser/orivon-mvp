// The question that adds an AI agent a site offers starts with only the groups that read switched on. A fixture agent (not the built-in one)
// uses the Web3 Score read it cannot go without and IPFS, which the person may switch off: the question shows the first as required, the
// group of IPFS that reads switched on and the group that keeps files switched off. Added as it starts, it holds the read and not the keeping;
// a second, added with the group that keeps files switched on first, holds both. The question says nothing is added before Add to browser.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/agent/e2e/e2e-ai-agent-install-start.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { readStoredGrants } from '../../../main/integrations/grant-store.js'
import { READS_START_ON_WORDS } from '../../../main/integrations/install-prompt.js'
import { agentSiteFiles } from '../../../../test/apps/integrations/agent-fixture/site.mjs'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../../../../test/support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, switchRow, waitQuestion } from '../../../../test/support/question-support.js'
import { launchPhase, profileOf, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { rowsOf } from './builtin-agent-codes-support.js'
import { AGENT_NAMES, AGENT_OWNERS, NAME_A, NAME_B, ORIGIN_A, ORIGIN_B, PRINCIPAL_A, PRINCIPAL_B, addFrom, installedOutcomes } from '../../../../test/integrations/ai-agent-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 4 + 300_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The IPFS rows of the question: the words of the group that reads and of the group that keeps files. */
const KEEPS_READ = 'through IPFS reads'
const KEEPS_STORE = 'through IPFS (add)'

/** The groups of each code the record of `principal` holds, as `CODE.group`. */
const grantedTo = (userData: string, principal: string): string[] =>
  (readStoredGrants(userData).find((record) => record.principal === principal)?.uses ?? []).flatMap((use) => use.groups.map((group) => `${use.code}.${group}`))

/** Adds the agent the site at `origin` offers, answering the question about replacing the one in use with `replace`, and gives the rows its install question started with. */
async function addAgent (app: ElectronApplication, origin: string, replace: string, switchStoreOn: boolean): Promise<Awaited<ReturnType<typeof rowsOf>>> {
  const before = (await installedOutcomes(app)).length
  await addFrom(app, origin)
  const question = await waitQuestion(app)
  await question.waitForSelector('.q:not(.arming)')
  const rows = await rowsOf(question)
  expect((await readQuestion(question)).message, 'the question says which rows start off and where to turn one on later').toContain(READS_START_ON_WORDS)
  const store = rows.find((row) => row.text.includes(KEEPS_STORE))
  if (switchStoreOn && store !== undefined) await switchRow(question, store.id)
  await answerQuestion(app, 'Add to browser')
  // The agent in use is the browser's own, or the first agent added: either way the question about replacing it comes next, and the added one is kept apart.
  const replacing = await waitQuestion(app)
  await replacing.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, replace)
  expect(await waitFor(async () => (await installedOutcomes(app)).length === before + 1, 90_000)).toBe(true)
  return rows
}

it('[app:ai-agent-install-ticks-only-what-reads] an AI agent a site offers is added with its optional groups that only read switched on and the ones that keep files off, and holds exactly the groups left on at Add to browser', async () => {
  await runPhase('ai-agent-install-start', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({
        a: await withDeclaredTree(agentSiteFiles({ appId: 'agent.a.example', agentId: 'helper', agentName: NAME_A, optionalKeep: true })),
        b: await withDeclaredTree(agentSiteFiles({ appId: 'agent.b.example', agentId: 'second', agentName: NAME_B, optionalKeep: true }))
      }, {})
      app = await launchPhase(rig, { names: AGENT_NAMES, owners: AGENT_OWNERS })
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // ---- 1. added as the question starts: the read is on, the keeping is off, the required use is fixed ----
      const first = await addAgent(app, ORIGIN_A, 'Replace', false)
      const switches = first.filter((row) => row.id !== '')
      check(`the required use has no switch (${JSON.stringify(first.map((row) => row.text))})`, first.some((row) => row.id === '' && row.text.includes('Web3 Score')))
      check(`the two groups of IPFS have a switch each (${JSON.stringify(switches)})`, switches.length === 2)
      check(`the group that reads starts on (${JSON.stringify(switches[0])})`, switches[0]?.text.includes(KEEPS_READ) === true && switches[0].on === true)
      check(`and the group that keeps files starts off (${JSON.stringify(switches[1])})`, switches[1]?.text.includes(KEEPS_STORE) === true && switches[1].on === false)
      const held = grantedTo(userData, PRINCIPAL_A)
      check(`Add to browser grants the required use and the group left on, and not the one left off (${JSON.stringify(held)})`, JSON.stringify(held) === JSON.stringify(['WEB3_SCORE_0_1.read', 'IPFS_0_1.read']))

      // ---- 2. the person switches the group that keeps files on before Add to browser: it is granted too ----
      const second = await addAgent(app, ORIGIN_B, `Keep ${NAME_A}`, true)
      const started = second.filter((row) => row.id !== '')
      check(`the second question starts the same way (${JSON.stringify(started.map((row) => row.on))})`, started.length === 2 && started[0]?.on === true && started[1]?.on === false)
      const both = grantedTo(userData, PRINCIPAL_B)
      check(`and the group switched on is granted with the rest (${JSON.stringify(both)})`, JSON.stringify(both) === JSON.stringify(['WEB3_SCORE_0_1.read', 'IPFS_0_1.read', 'IPFS_0_1.store']))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
