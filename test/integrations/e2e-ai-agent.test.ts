// An AI agent a site offers, in the real shell. Two sites each offer one agent (the fixture of test/apps/integrations/agent-fixture/,
// whose page is the seal probe's). The browser's own agent is the one in use in a fresh profile; the first site's agent is added with
// one question and then the question about replacing the browser's own, which Replace answers, and its host runs as a hidden page of
// its own session with no network: its page is handed no `net` and no `provideTunnel`, and nothing it tries reaches a loopback
// probe, where the same attempts from a host with none of the seal do. The second is added with the question about replacing the
// first, stays idle until chosen (its host does not start), and Make default asks the same question again before the first goes
// idle and its host ends. The Integrations page lists the browser's own agent before the first, and lists each with its state.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ai-agent.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import type { IntegrationHostSeam } from '../../src/main/dev/dev-integration-install.js'
import type { SealRequest, SealSeam } from '../../src/main/integration-host/seal-test-seam.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { indexCount, indexRow, openFromIndex, openIntegrations } from '../support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, profileOf } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { addFrom, AGENT_NAMES, AGENT_OWNERS, BUILT_IN_NAME, installedOutcomes, NAME_A, NAME_B, ORIGIN_A, ORIGIN_B, PRINCIPAL_A, PRINCIPAL_B, REPLACE_TITLE, startAgentSites, storedSetting } from './ai-agent-support.js'
import { KINDS, pinSealProbe, startProbes } from './seal-probe-support.js'
import type { Kind } from './seal-probe-support.js'

const CONTROL_ORIGIN = 'https://agent-control.test'
/**
 * Every way the probe page tries to leave that the control can be shown to get through to the probe. Left out: a lookup, which no
 * listener sees; a navigation, which replaces the page; and a preconnect hint, which this build does not act on from a page (the seal
 * spec measures it by the session's own call, which a pooled host does not offer).
 */
const ATTEMPTS: readonly Kind[] = KINDS.filter((kind) => kind !== 'navigation' && kind !== 'dns-prefetch' && kind !== 'preconnect')
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 4 + 600_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Started { readonly ok: boolean, readonly reason?: string, readonly detail?: string }
interface Surface { readonly type: string, readonly keys: string[], readonly version: unknown }
interface HostFacts { readonly url: string, readonly type: string }

async function hosting<T> (app: ElectronApplication, method: keyof IntegrationHostSeam, ...args: unknown[]): Promise<T> {
  return await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevIntegrationHosting?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevIntegrationHosting
    if (found === undefined) throw new Error('the integration hosting seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as T
}

async function seal<T> (app: ElectronApplication, method: keyof SealSeam, ...args: unknown[]): Promise<T> {
  return await app.evaluate(async (_electron, [name, params]) => {
    const seam = (globalThis as unknown as { __orivonDevIntegrationHostSeal?: Record<string, (...rest: unknown[]) => Promise<unknown>> }).__orivonDevIntegrationHostSeal
    if (seam === undefined) throw new Error('the seal seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await seam[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as T
}

/** What the registry holds of the agents, as `[name, state]`, in the order of their rows. */
const agentRows = (userData: string): Array<[string, string]> => readInstalledEntries(userData).filter((entry) => entry.type === 'ai-agent').sort((a, b) => a.order - b.order).map((entry) => [entry.name, entry.state])

const settle = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, ABSENCE_SETTLE_MS * 2) }) }

/** Runs every attempt of the probe page in the page `run` calls, against loopback probes of its own, and says which kinds reached one. */
async function attempted (run: (config: { kinds: readonly Kind[], ports: unknown, token: string }) => Promise<unknown>): Promise<{ report: Record<string, string>, reached: string[] }> {
  const probes = await startProbes()
  try {
    const report = await run({ kinds: ATTEMPTS, ports: probes.ports, token: Math.random().toString(36).slice(2, 10) }) as Record<string, string>
    await settle()
    return { report, reached: probes.reached() }
  } finally {
    await probes.close()
  }
}

it('[app:ai-agent-runs-sealed-with-no-network] [app:ai-agent-one-in-use-replace-asks] an AI agent is added with one question and runs with no network, a second is added idle after the question about replacing the first, and choosing it asks again', async () => {
  await runPhase('ai-agent', async (check) => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-agent-e2e-'))
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startAgentSites()
      app = await launchPhase(rig, { names: AGENT_NAMES, owners: AGENT_OWNERS })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // ---- 1. before any agent is added: the browser's own is the one in use, and the only row ----
      const page = await openIntegrations(app, chrome)
      check('the index has a row for the AI agent', await indexRow(page, 'AI agent').count() === 1)
      await openFromIndex(page, 'AI agent')
      check('the list shows the agent that comes with the browser as the one in use', await waitFor(async () => await page.locator('.irow', { hasText: BUILT_IN_NAME }).locator('.default-badge').isVisible().catch(() => false), 20_000))
      check('and it is the only row, with no empty block and no "Nothing here yet"', await page.locator('.irow').count() === 1 && await page.locator('.empty-state').count() === 0 && !(await page.getByText('Nothing here yet').isVisible().catch(() => false)))

      // ---- 2. add the first agent: one question that turns AI agents on, then the one about replacing the browser's own ----
      check('AI agents are off in a fresh profile, and no agent host runs', storedSetting(userData, 'ai.agent') !== true && (await hosting<string[]>(app, 'live')).length === 0)
      await addFrom(app, ORIGIN_A)
      const adding = await waitQuestion(app)
      await adding.waitForSelector('.q:not(.arming)')
      const addQuestion = await readQuestion(adding)
      check(`the question names the agent as an AI agent (${JSON.stringify([addQuestion.title, addQuestion.message])})`, /AI agent/.test(`${addQuestion.title} ${addQuestion.message} ${addQuestion.facts.join(' ')} ${addQuestion.choices.join(' ')}`) && addQuestion.buttons.includes('Add to browser'))
      check(`and says adding it turns AI agents on (${addQuestion.message})`, addQuestion.message.includes(`adding ${NAME_A} turns them on`))
      await answerQuestion(app, 'Add to browser')
      const taking = await waitQuestion(app)
      await taking.waitForSelector('.q:not(.arming)')
      const takeQuestion = await readQuestion(taking)
      check(`the agent is added beside the browser's own, and the question asks to replace it (${JSON.stringify([takeQuestion.title, takeQuestion.message])})`,
        takeQuestion.title === REPLACE_TITLE && takeQuestion.message.includes(NAME_A) && takeQuestion.message.includes(`${BUILT_IN_NAME} (built in)`))
      check(`its first button keeps the browser's own agent (${JSON.stringify(takeQuestion.buttons)})`, takeQuestion.buttons.join() === `Keep ${BUILT_IN_NAME},Replace`)
      await answerQuestion(app, 'Replace')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)
      check('the switch is on once the agent is added', await waitFor(() => storedSetting(userData, 'ai.agent') === true, 20_000))
      const first = (await installedOutcomes(app))[0]
      check(`the agent is added (${JSON.stringify(first)})`, first?.outcome === 'installed' && first.ids?.length === 1)
      check(`it is the one in use (${JSON.stringify(agentRows(userData))})`, await waitFor(() => JSON.stringify(agentRows(userData)) === JSON.stringify([[NAME_A, 'on']]), 20_000))
      check('the list shows it with the Default badge, and the browser\'s own agent idle', await waitFor(async () =>
        await page.locator('.irow', { hasText: NAME_A }).locator('.default-badge').isVisible().catch(() => false) && await page.locator('.irow', { hasText: BUILT_IN_NAME }).locator('.row-idle').isVisible().catch(() => false), 20_000))
      check('the index counts two', await waitFor(async () => (await indexCount(page, 'AI agent').catch(() => '')) === '2', 20_000))
      await openFromIndex(page, 'AI agent')

      // ---- 3. it runs: a hidden page in a session of its own, handed no network ----
      const started = await hosting<Started>(app, 'start', PRINCIPAL_A)
      check(`its host starts with no tab of the site open (${JSON.stringify(started)})`, started.ok)
      const hosts = await hosting<HostFacts[]>(app, 'hosts')
      check(`one host is alive, a view that is no window, at the entry the site declared (${JSON.stringify(hosts)})`, hosts.length === 1 && hosts[0]?.type === 'offscreen' && hosts[0].url === `${ORIGIN_A}/index.html`)
      const surface = await hosting<Surface>(app, 'surface', PRINCIPAL_A)
      check(`the page is handed the integration surface with agent and no net and no provideTunnel (${JSON.stringify(surface)})`, surface.type === 'object' && surface.version === 0 && surface.keys.join() === 'agent,condition,provide,refusal,secrets,unavailable,use,version')
      const sealed = await attempted(async (config) => await hosting(app!, 'call', PRINCIPAL_A, 'runSealProbe', config))
      check(`nothing the agent's page tries reaches the probe (${JSON.stringify(sealed.reached)})`, sealed.reached.length === 0)
      check(`and the page ran every attempt (${Object.keys(sealed.report).length})`, ATTEMPTS.every((kind) => kind in sealed.report))

      // The control: the same attempts from a host with none of the seal reach the probe, so an empty answer above means something.
      const pinned = await pinSealProbe(join(folder, 'bundles'), CONTROL_ORIGIN)
      const control = await seal<string>(app, 'open', { mode: 'control', folder: pinned.folder, origin: CONTROL_ORIGIN, declarationId: 'control', bundleHash: pinned.bundleHash } satisfies SealRequest)
      let unsealed: Awaited<ReturnType<typeof attempted>>
      try {
        unsealed = await attempted(async (config) => await seal(app!, 'call', control, 'runSealProbe', config))
      } finally {
        await seal(app, 'close', control)
      }
      const notReached = ATTEMPTS.filter((kind) => !unsealed.reached.includes(kind))
      check(`the same attempts from a host with none of the seal reach it, kind by kind (not reached: ${JSON.stringify(notReached)})`, notReached.length === 0)

      // ---- 4. a second agent: added after the question about replacing, which Keep answers; it stays idle and does not run ----
      await addFrom(app, ORIGIN_B)
      await answerQuestion(app, 'Add to browser')
      const replacing = await waitQuestion(app)
      await replacing.waitForSelector('.q:not(.arming)')
      const keepQuestion = await readQuestion(replacing)
      check(`the question asks to replace the agent in use, naming both (${JSON.stringify(keepQuestion)})`,
        keepQuestion.title === REPLACE_TITLE && keepQuestion.message.includes(NAME_B) && keepQuestion.message.includes(NAME_A) && keepQuestion.warning)
      check(`its first button keeps the one in use and Replace takes a second press (${JSON.stringify(keepQuestion.buttons)})`, keepQuestion.buttons.join() === `Keep ${NAME_A},Replace` && keepQuestion.doubleNote !== '')
      await answerQuestion(app, `Keep ${NAME_A}`)
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 2, 60_000)).toBe(true)
      check(`the second is added idle and the first stays in use (${JSON.stringify(agentRows(userData))})`, await waitFor(() => JSON.stringify(agentRows(userData)) === JSON.stringify([[NAME_A, 'on'], [NAME_B, 'idle']]), 20_000))
      const idle = await hosting<Started>(app, 'start', PRINCIPAL_B)
      check(`an idle agent's host does not start (${JSON.stringify(idle)})`, !idle.ok)
      check('and the agent in use still runs, alone', (await hosting<string[]>(app, 'live')).join() === PRINCIPAL_A)
      check('the list shows the second as Idle with Make default', await waitFor(async () => {
        const row = page.locator('.irow', { hasText: NAME_B })
        return await row.locator('.row-idle').isVisible().catch(() => false) && await row.getByRole('button', { name: `Make ${NAME_B} the default` }).isVisible().catch(() => false)
      }, 20_000))

      // ---- 5. choosing it asks again; Keep changes nothing, Replace takes a second press and swaps them ----
      const choose = page.getByRole('button', { name: `Make ${NAME_B} the default` })
      await choose.click()
      const again = await waitQuestion(app)
      await again.waitForSelector('.q:not(.arming)')
      check('the same question is asked when the person chooses it on the page', (await readQuestion(again)).title === REPLACE_TITLE)
      await answerQuestion(app, `Keep ${NAME_A}`)
      check('the page says the agent stays as it was', await waitFor(async () => await page.getByText('stays as it was').isVisible().catch(() => false), 20_000))
      check('and nothing changed', JSON.stringify(agentRows(userData)) === JSON.stringify([[NAME_A, 'on'], [NAME_B, 'idle']]) && (await hosting<string[]>(app, 'live')).join() === PRINCIPAL_A)

      await choose.click()
      await waitQuestion(app)
      await answerQuestion(app, 'Replace')
      check(`the second is the agent in use and the first is idle (${JSON.stringify(agentRows(userData))})`, await waitFor(() => JSON.stringify(agentRows(userData)) === JSON.stringify([[NAME_A, 'idle'], [NAME_B, 'on']]), 20_000))
      check('the first agent\'s host has ended', await waitFor(async () => (await hosting<string[]>(running, 'live')).length === 0 && (await hosting<HostFacts[]>(running, 'hosts')).length === 0, 30_000))
      const refused = await hosting<Started>(app, 'start', PRINCIPAL_A)
      check(`and an idle agent's host does not start again (${JSON.stringify(refused)})`, !refused.ok)
      check('the page shows the second with the Default badge and the first as Idle', await waitFor(async () =>
        await page.locator('.irow', { hasText: NAME_B }).locator('.default-badge').isVisible().catch(() => false) && await page.locator('.irow', { hasText: NAME_A }).locator('.row-idle').isVisible().catch(() => false), 20_000))

      // ---- 6. the new agent runs, sealed the same way ----
      const next = await hosting<Started>(app, 'start', PRINCIPAL_B)
      check(`the chosen agent's host starts (${JSON.stringify(next)})`, next.ok)
      const nextSurface = await hosting<Surface>(app, 'surface', PRINCIPAL_B)
      check(`and is handed no net and no provideTunnel either (${JSON.stringify(nextSurface)})`, nextSurface.keys.join() === 'agent,condition,provide,refusal,secrets,unavailable,use,version')
      const nextSealed = await attempted(async (config) => await hosting(app!, 'call', PRINCIPAL_B, 'runSealProbe', config))
      check(`nothing it tries reaches the probe (${JSON.stringify(nextSealed.reached)})`, nextSealed.reached.length === 0)

      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
      rmSync(folder, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
