// The question that adds an AI agent a site offers starts with only the groups that read switched on. A fixture agent (not the built-in one)
// uses the Web3 Score read it cannot go without and IPFS, which the person may switch off: the question shows the first as required, the
// group of IPFS that reads switched on and the group that keeps files switched off. Added as it starts, it holds the read and not the keeping;
// a second, added with the group that keeps files switched on first, holds both. The question says nothing is added before Add to browser.
// An agent that uses the wallet beside the page reader is offered both, the question says in one line what that means, and once the person has said yes it
// holds both, in its host and after a restart, whose pass over the rules takes neither.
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
import { seam } from '../../../../test/integrations/install-seam-support.js'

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

/** The functions the agent's own page is handed for the wallet's Ethereum code and for the page reader, `null` for one it does not hold. */
async function handedTo (app: ElectronApplication, principal: string): Promise<{ readonly wallet: string[] | null, readonly web: string[] | null }> {
  // An agent's host starts when its panel opens or a call needs it: nothing here opens one.
  const started = await seam<{ ok: boolean }>(app, 'start', principal)
  expect(started.ok, JSON.stringify(started)).toBe(true)
  return await seam(app, 'call', principal, 'eval', `(async () => {
    const [wallet, web] = await window.orivonIntegration.use(['ETH_0_1', 'WEB_FETCH_0_1'])
    const names = (handle) => handle === null ? null : Object.keys(handle).filter((name) => typeof handle[name] === 'function').sort()
    return { wallet: names(wallet), web: names(web) }
  })()`)
}

it('[app:ai-agent-holds-the-wallet-and-the-web-after-the-persons-yes] an AI agent a site offers is offered the wallet beside the page reader, its question says what that means, and it holds both once the person said yes, after a restart too', async () => {
  await runPhase('ai-agent-wallet-and-web', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({
        a: await withDeclaredTree(agentSiteFiles({ appId: 'agent.a.example', agentId: 'helper', agentName: NAME_A, walletAndWeb: true })),
        b: await withDeclaredTree(agentSiteFiles({ appId: 'agent.b.example', agentId: 'second', agentName: NAME_B }))
      }, {})
      app = await launchPhase(rig, { names: AGENT_NAMES, owners: AGENT_OWNERS })
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // ---- 1. the question offers both and says what holding both means ----
      await addFrom(app, ORIGIN_A)
      const question = await waitQuestion(app)
      await question.waitForSelector('.q:not(.arming)')
      const said = await readQuestion(question)
      check(`the question says in one line that it can read the web and ask for a signature or a payment (${JSON.stringify(said.facts)})`,
        said.facts.includes('It can read the web and ask you to sign or pay: every payment and signature still needs your press.'))
      check('and leaves neither off for the other', !said.facts.some((fact) => fact.includes('cannot use')))
      const rows = (await rowsOf(question)).filter((row) => row.id !== '')
      check(`the wallet's rows start off or read only, each with a switch (${JSON.stringify(rows)})`, rows.length > 2)
      for (const row of rows) if (!row.on) await switchRow(question, row.id)
      await answerQuestion(app, 'Add to browser')
      const replacing = await waitQuestion(app)
      await replacing.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Replace')
      check('it is added', await waitFor(async () => (await installedOutcomes(app as ElectronApplication)).at(-1)?.outcome === 'installed', 90_000))

      // ---- 2. it holds both, in the record and in its own page ----
      const codesOf = (): string[] => [...new Set(grantedTo(userData, PRINCIPAL_A).map((group) => group.split('.')[0] ?? ''))].sort()
      check(`the record holds the wallet and the page reader (${JSON.stringify(grantedTo(userData, PRINCIPAL_A))})`, codesOf().join() === 'ETH_0_1,WEB3_SCORE_0_1,WEB_FETCH_0_1')
      const handed = await handedTo(app, PRINCIPAL_A)
      check(`and its page is handed both (${JSON.stringify(handed)})`, handed.wallet !== null && handed.wallet.length > 0 && handed.web?.includes('fetchText') === true)

      // ---- 3. the pass over the rules at the next start takes neither ----
      await closeElectron(app, { keepProfile: true })
      app = await launchPhase(rig, { names: AGENT_NAMES, owners: AGENT_OWNERS, reuse: userData })
      const after = await handedTo(app, PRINCIPAL_A)
      check(`after a restart it still holds both (${JSON.stringify(after)})`, codesOf().join() === 'ETH_0_1,WEB3_SCORE_0_1,WEB_FETCH_0_1' && JSON.stringify(after) === JSON.stringify(handed))
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
