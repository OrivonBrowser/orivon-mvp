// The Claude Code package answers a site's call in the real shell: the package is added as any site's integration is, with the question that names its program, and runs a program that stands in for the
// person's Claude Code (`./claude-package-support.ts`).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/claude-code/e2e/e2e-claude-code-provider.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { pageCall } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { openSite } from '../../../../test/integrations/code-support.js'
import { outcome, seam, startInstall } from '../../../../test/integrations/install-seam-support.js'
import { MODEL_CODE } from '../../../../test/integrations/model-support.js'
import { asking, siteRespond, textOf } from '../../../../test/integrations/site-models-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { CLAUDE_ORIGIN, CLAUDE_ROW_ID, CLAUDE_SITE, claudeFixture } from './claude-package-support.js'
import type { ClaudeFixture } from './claude-package-support.js'

const API_KEY_LOGIN = { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' }

let fixture: ClaudeFixture
let rig: Rig
let app: ElectronApplication
let site: Awaited<ReturnType<typeof openSite>>

beforeAll(async () => {
  fixture = claudeFixture()
  rig = await startRig({ v1: await withDeclaredTree(await fixture.site()) }, {})
  app = await launchPhase(rig, { names: { [CLAUDE_SITE]: 'v1' }, owners: ownedByPublisher(CLAUDE_SITE), env: fixture.env })
  await stubNativeDialogs(app)
  await startInstall(app, CLAUDE_ORIGIN)
  const question = await waitQuestion(app, 90_000)
  await question.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  const added = await outcome(app, 1)
  if (added.outcome !== 'installed') throw new Error(`the package was not added: ${JSON.stringify(added)}`)
  const placed = await seam<{ ok: boolean, reason?: string }>(app, 'place', CLAUDE_ROW_ID, MODEL_CODE, 0)
  if (!placed.ok) throw new Error(`the row was not placed first: ${JSON.stringify(placed)}`)
  site = await openSite(app, findChrome(app), 'claude-asker', [{ code: MODEL_CODE, groups: ['respond'], budgets: { respond: 100_000 } }])
}, 300_000)

afterAll(async () => {
  await site?.site.close().catch(() => {})
  if (app !== undefined) await closeElectron(app)
  await rig?.close()
  fixture?.dispose()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

// Paying per request is off, as it starts: a plan that cannot answer ends the call at a limit, so no connection that bills takes it over.
const ask = async (prompt: string): ReturnType<typeof siteRespond> => await siteRespond(site.site, site.view, asking(prompt))
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }

it('[app:claude-code-streams-an-answer] a site reads the answer the program streamed, and the program was started with fixed flags and no credential or runtime variable of the browser', async () => {
  fixture.forget()
  const answer = await ask('script:plain')
  expect(answer.error).toBeNull()
  expect(textOf(answer)).toBe('Hello, world')
  expect(answer.final).toMatchObject({ stopReason: 'end' })
  const [start] = fixture.starts()
  expect(start?.args).toEqual(expect.arrayContaining(['-p', '--input-format', 'stream-json', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands']))
  expect(start?.envNames.filter((name) => /^(ANTHROPIC|CLAUDE|AWS|AZURE|GOOGLE|OPENAI|GITHUB|NODE_OPTIONS|[E]LECTRON)/.test(name))).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-slash-commands-never-reach-the-program] a message that begins with a slash reaches the program as words', async () => {
  fixture.forget()
  const answer = await ask('/config model=opus')
  expect(textOf(answer)).toBe('You said: User: /config model=opus')
  expect(fixture.turns().filter((turn) => turn.command)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-cancel-ends-the-process-and-its-children] a site that leaves its stream ends the program', async () => {
  fixture.forget()
  const first = await pageCall(site.site, site.view, async (code: string, asked: Record<string, unknown>): Promise<string> => {
    const handle = await (window as unknown as { orivon: { use: (code: string) => Promise<Record<string, (request: unknown) => AsyncIterable<{ text?: string }>>> } }).orivon.use(code)
    for await (const item of handle['respond']!(asked)) return item.text ?? ''
    return ''
  }, MODEL_CODE, asking('script:hang'))
  expect(first).toBe('Starting')
  const pid = fixture.starts()[0]?.pid ?? 0
  expect(pid).toBeGreaterThan(0)
  expect(await waitFor(() => !alive(pid), 15_000)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-login-is-checked-before-each-session] a login that became an API key is refused when the next session would start, and the program is given no conversation', async () => {
  fixture.forget()
  fixture.be({ auth: API_KEY_LOGIN })
  const answer = await ask('script:plain')
  expect(answer.error?.code).toBe('limit')
  expect(fixture.starts()).toEqual([])
  fixture.be({})
}, QA_TEST_TIMEOUT_MS)

it('[app:claude-code-spent-plan-rests-until-asked-again] a spent plan ends the call, and the next call is refused without starting the program', async () => {
  fixture.forget()
  expect((await ask('script:plan-limit')).error?.code).toBe('limit')
  const started = fixture.starts().length
  expect((await ask('script:plain')).error?.code).toBe('limit')
  expect(fixture.starts()).toHaveLength(started)
}, QA_TEST_TIMEOUT_MS)
