// A model the person connected answers LLM_0_1 in the real shell. A fixture speaks the OpenAI stream over https on a name the test's resolver maps to loopback
// (test/integrations/model-server.ts); the connection is added through the test build's hook, its row is put first, and the integration `asker` of
// test/apps/integrations/scripted-model/ reads the answer as any integration does. The scripted model `a` is the second provider.
//
// What it proves: the stream reaches the asker through the base (items, usage, the stop); cancel closes the fixture's socket; a spent plan answers `unavailable`
// with the reason `usage-limit` and the call walks on to the second provider only before the first item; the call record and the files of the profile hold no
// key and no content; Clear browsing data forgets the calls of the span it clears; removing the connection takes the key, the row and the provider away.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-model-providers.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { LedgerEntry } from '../../src/main/standards/model-providers/call-ledger.js'
import type { ConnectionView, ModelStatus } from '../../src/main/standards/model-providers/model-service.js'
import { selfSigned } from '../support/self-signed.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import type { Page } from 'playwright'
import { profileOf } from '../web3/app-update-support.js'
import { startModelServer } from './model-server.js'
import type { ModelServer } from './model-server.js'
import { KEYRING_ENV, FIXTURE_KEY, addConnection, connectionTo, hook, placeFirst, profileFile } from './model-provider-support.js'
import { launchModels, modelWhen, principalOf } from './model-support.js'
import type { ModelRun } from './model-support.js'

const HOST = 'models.fixture.test'
let dir: string
let server: ModelServer
let run: ModelRun
let asker: Awaited<ReturnType<ModelRun['consumer']>>
let connection: ConnectionView

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-model-providers-e2e-'))
  const certificate = selfSigned(dir, [HOST])
  server = await startModelServer({ tls: certificate, host: HOST })
  run = await launchModels({
    env: KEYRING_ENV,
    args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, `--ignore-certificate-errors-spki-list=${certificate.spki}`]
  })
  connection = await addConnection(run.app, connectionTo(server.baseUrl, 'fixture-small'), FIXTURE_KEY)
  await placeFirst(run.app, connection.id)
  asker = await run.consumer('model-asker')
}, 300_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await server?.close().catch(() => {})
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const text = (value: string): Record<string, unknown> => ({ type: 'text', text: value })
const calls = async (): Promise<readonly LedgerEntry[]> => await hook<readonly LedgerEntry[]>(run.app, 'calls')
const stateOf = async (): Promise<ConnectionView | undefined> => (await hook<readonly ConnectionView[]>(run.app, 'connections')).find((each) => each.id === connection.id)
const origin = (): string => new URL(server.baseUrl).origin

it('[app:model-provider-streams-an-answer-through-the-base] an integration that declares LLM_0_1 reads an answer the connected model streamed: its text in order, the usage, the stop, with the key and the conversation on the wire', async () => {
  server.requests.length = 0
  const answer = await run.chat(asker, 'script:plain')
  expect(answer.error).toBeNull()
  expect(answer.items.filter((item) => item.type === 'text')).toEqual([text('Hello'), text(', '), text('world')])
  expect(answer.items.filter((item) => item.type === 'usage')).toHaveLength(1)
  expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
  expect(server.requests).toHaveLength(1)
  expect(server.requests[0]).toMatchObject({ method: 'POST', path: '/v1/chat/completions', authorization: `Bearer ${FIXTURE_KEY}`, model: 'fixture-small', stream: true, messages: 2, last: 'script:plain' })
  expect((await run.state('a')).started, 'the scripted model was not asked: the connected model answered').toEqual([])
  expect(await stateOf()).toMatchObject({ state: 'connected', reason: '', billing: 'per-request', local: false })
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-keeps-a-record-without-content] the call is in the record with its caller, connection, model, destination origin and tokens, and neither the record, the files of the profile nor the report say what was asked, answered or the key', async () => {
  const entry = (await calls()).at(-1)
  expect(entry).toMatchObject({ provider: connection.id, model: 'fixture-small', destination: origin(), inputTokens: 10, outputTokens: 4, outcome: 'end' })
  expect(entry?.caller, 'it names the asking integration').toContain('scripted-model.eth')
  const profile = profileOf(run.app)
  const kept = [profileFile(profile, 'model-connections.json'), profileFile(profile, 'model-credentials.json'), profileFile(profile, 'model-calls.json')]
  expect(kept[0]).toContain('Fixture service')
  expect(kept[1], 'the key is kept at all').not.toBe('')
  for (const file of kept) expect(file, 'no key in any file').not.toContain(FIXTURE_KEY)
  for (const file of kept) expect(file, 'no content in any file').not.toMatch(/script:plain|Hello|Answer briefly/)
  expect(JSON.stringify(await calls())).not.toMatch(/script:plain|Hello|Answer briefly|sk-e2e/)
  const statuses = await hook<readonly ModelStatus[]>(run.app, 'statuses')
  expect(statuses[0]).toMatchObject({ kind: 'openai-compatible', billing: 'per-request', local: false, state: 'connected', calls: 1, outcomes: { end: 1 }, inputTokens: 10, outputTokens: 4 })
  expect(JSON.stringify(statuses)).not.toMatch(/Fixture service|fixture\.test|sk-e2e|fixture-small|model-/)
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-cancel-closes-the-socket] an integration that leaves its stream cancels the call, and the fixture sees the socket close before the answer was over', async () => {
  server.queue('hang')
  const before = server.closedEarly()
  const left = await run.chat(asker, 'x', { stopAfter: 1 })
  expect(left.items).toEqual([text('Starting')])
  await server.waitClosed(before + 1)
  expect((await calls()).at(-1)).toMatchObject({ provider: connection.id, outcome: 'cancelled' })
  expect((await stateOf())?.state, 'the person ending a call says nothing against the connection').toBe('connected')
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-usage-limit-walks-on-before-the-first-item] a spent plan is unavailable with the reason usage-limit before an item and the next provider answers; after an item the failure is the answer and no other provider is asked', async () => {
  await run.reset()
  server.requests.length = 0
  server.queue('plan-limit')
  const walked = await run.chat(asker, 'script:plain')
  expect(walked.items, 'the second provider answered').toEqual([text('Hello'), text(', '), text('world')])
  expect(walked.final?.stopReason).toBe('end')
  expect(walked.error).toBeNull()
  expect(server.requests, 'the connected model was asked once, and not again').toHaveLength(1)
  expect((await modelWhen(run, 'a', (state) => state.started.length === 1)).started).toEqual(['respond'])
  expect((await calls()).at(-1)).toMatchObject({ provider: connection.id, outcome: 'usage-limit' })
  expect(await stateOf()).toMatchObject({ state: 'usage-limit', reason: 'usage-limit' })

  await run.reset()
  const recovered = await run.chat(asker, 'script:plain')
  expect(recovered.final?.stopReason).toBe('end')
  expect((await run.state('a')).started, 'it is asked first again and answers').toEqual([])
  expect((await stateOf())?.state).toBe('connected')

  server.queue('stream-error')
  const broken = await run.chat(asker, 'script:plain')
  expect(broken.items, 'what was read stays read').toEqual([text('Starting')])
  expect(broken.final).toBeNull()
  expect(broken.error).toBe('unavailable')
  expect((await run.state('a')).started, 'a stream already begun is never taken over').toEqual([])
  expect((await calls()).at(-1)).toMatchObject({ provider: connection.id, outcome: 'connection' })
  expect(await stateOf()).toMatchObject({ state: 'failing', reason: 'connection' })
}, QA_TEST_TIMEOUT_MS)

/** Clear browsing data from the Settings page, as a person does: the history range chosen (or none), and the cookies and site data box as asked. */
async function clearBrowsingData (history: 'none' | 'hour' | 'all', cookies: boolean): Promise<void> {
  await run.chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/privacy') })
  expect(await waitFor(() => run.app.windows().some((window) => window.url().startsWith('orivon://settings')))).toBe(true)
  const settings = run.app.windows().find((window) => window.url().startsWith('orivon://settings')) as Page
  await settings.waitForSelector('#row-clear-data')
  const block = settings.locator('#row-clear-data')
  const box = block.locator('label', { hasText: 'Browsing history' }).locator('input')
  if (history === 'none') await box.uncheck()
  else {
    await box.check()
    await block.locator('select').selectOption(history)
  }
  const data = block.locator('label', { hasText: 'Cookies and site data' }).locator('input')
  if (cookies) await data.check(); else await data.uncheck()
  await block.locator('button', { hasText: 'Clear data' }).click()
  await block.locator('button', { hasText: 'Click again to clear' }).click()
  expect(await waitFor(async () => (await block.locator('[role=status]').textContent()) === 'Cleared.')).toBe(true)
}

it('[app:model-provider-record-goes-with-the-history] Clear browsing data forgets the calls of the span of history it clears, in memory and in the profile, and the cookies box alone leaves them', async () => {
  const profile = profileOf(run.app)
  const asked = async (): Promise<void> => { expect((await run.chat(asker, 'script:plain')).final?.stopReason).toBe('end') }
  await asked()
  expect((await calls()).length).toBeGreaterThan(0)
  expect(profileFile(profile, 'model-calls.json')).toContain('scripted-model.eth')

  await clearBrowsingData('none', true)
  expect((await calls()).length, 'cookies and site data are not history').toBeGreaterThan(0)

  await clearBrowsingData('hour', false)
  expect(await waitFor(async () => (await calls()).length === 0)).toBe(true)
  expect(profileFile(profile, 'model-calls.json')).not.toContain('scripted-model.eth')

  await asked()
  expect((await calls()).length).toBeGreaterThan(0)
  await clearBrowsingData('all', false)
  expect(await waitFor(async () => (await calls()).length === 0)).toBe(true)
  expect(profileFile(profile, 'model-calls.json')).not.toContain('scripted-model.eth')
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-remove-takes-everything-away] removing the connection deletes its key, its row and its provider, and the next call is answered by the scripted model', async () => {
  const profile = profileOf(run.app)
  expect(await hook<boolean>(run.app, 'remove', connection.id)).toBe(true)
  expect(profileFile(profile, 'model-connections.json')).not.toContain(connection.id)
  expect(profileFile(profile, 'model-credentials.json')).not.toContain(connection.id)
  expect(await hook<readonly ConnectionView[]>(run.app, 'connections')).toEqual([])
  const rows = await run.app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrations: { entries: () => Array<{ id: string }> } }).__orivonDevIntegrations.entries().map((row) => row.id))
  expect(rows.some((id) => id.startsWith('builtin:model-'))).toBe(false)
  await run.reset()
  server.requests.length = 0
  const after = await run.chat(asker, 'script:plain')
  expect(after.final?.stopReason).toBe('end')
  expect(server.requests, 'the removed connection is not asked').toEqual([])
  expect((await modelWhen(run, 'a', (state) => state.started.length === 1)).started).toEqual(['respond'])
  expect(principalOf('asker')).toContain('asker')
}, QA_TEST_TIMEOUT_MS)
