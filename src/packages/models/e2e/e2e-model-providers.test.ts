// A model the person connected in the AI models package answers LLM_0_1 in the real shell. A fixture speaks the service's stream over https at the address the browser has for it (a test stand-in serves
// that name on loopback, test/integrations/model-server.ts); the connection is added on the package's page, the package's row is put first, and the integration `asker` of
// test/apps/integrations/scripted-model/ reads the answer as any integration does. The scripted model `a` is the second provider.
//
// What it proves: the stream reaches the asker through the base (items, usage, the stop); cancel closes the fixture's socket; a spent balance walks on to the second provider only before the first
// item; what the page keeps of the calls and what a report says of them hold no key and no content; removing the connection takes the key and the description away.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/models/e2e/e2e-model-providers.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { selfSigned } from '../../../../test/support/self-signed.js'
import { startModelServer } from '../../../../test/integrations/model-server.js'
import type { ModelServer } from '../../../../test/integrations/model-server.js'
import { launchModels, modelWhen } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'
import { FIXTURE_KEY, KEYRING_ENV, addConnection, allStored, connectionsPage, outcomesOf, placePackageFirst, removeConnection, reportText, rowById, rows, stored } from './models-package-support.js'

const HOST = 'api.openai.com'
let dir: string
let server: ModelServer
let run: ModelRun
let page: Page
let asker: Awaited<ReturnType<ModelRun['consumer']>>
let id = ''

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-model-providers-e2e-'))
  const certificate = selfSigned(dir, [HOST])
  server = await startModelServer({ flavor: 'openai', key: FIXTURE_KEY, tls: certificate })
  run = await launchModels({ env: KEYRING_ENV, standIns: { dir, certificate, hosts: { [HOST]: server.port } } })
  asker = await run.consumer('model-asker')
  page = await connectionsPage(run.app)
  id = (await addConnection(run.app, page, { kind: 'openai', name: 'Fixture service', key: FIXTURE_KEY })).id
  await placePackageFirst(run.app)
}, 300_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await server?.close().catch(() => {})
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const text = (value: string): Record<string, unknown> => ({ type: 'text', text: value })
const answered = async (): Promise<void> => { expect((await run.chat(asker, 'script:plain')).final?.stopReason).toBe('end') }

it('[app:model-provider-streams-an-answer-through-the-base] an integration that declares LLM_0_1 reads an answer the connected model streamed: its text in order, the usage, the stop, with the key on the wire', async () => {
  server.requests.length = 0
  const answer = await run.chat(asker, 'script:plain')
  expect(answer.error).toBeNull()
  expect(answer.items.filter((item) => item.type === 'text')).toEqual([text('Hello'), text(', '), text('world')])
  expect(answer.items.filter((item) => item.type === 'usage')).toHaveLength(1)
  expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
  expect(server.requests).toHaveLength(1)
  expect(server.requests[0]).toMatchObject({ method: 'POST', path: '/v1/responses', authorization: `Bearer ${FIXTURE_KEY}`, stream: true })
  expect((await run.state('a')).started, 'the scripted model was not asked: the connected model answered').toEqual([])
  expect(await rowById(page, id)).toMatchObject({ state: 'connected', reason: '', billing: 'per-request', local: false })
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-keeps-a-record-without-content] the call is counted for its connection with its tokens and outcome, and neither what the page keeps nor the report says what was asked, answered or the key', async () => {
  expect(await rowById(page, id)).toMatchObject({ calls: 1, inputTokens: 10, outputTokens: 4 })
  expect(await outcomesOf(page, id)).toEqual({ end: 1 })
  const kept = await allStored(page)
  expect(kept, 'the description is kept').toContain('Fixture service')
  expect(await stored(page, `key:${id}`), 'the key is kept at all').not.toBe('')
  expect(kept, 'no key in the clear').not.toContain(FIXTURE_KEY)
  expect(kept, 'no content').not.toMatch(/script:plain|Hello|Answer briefly/)
  expect(await stored(page, 'usage'), 'the record names no site').not.toContain('scripted-model')
  const report = await reportText(run.app)
  expect(report, 'the report states the connection').toContain('c1.kind')
  expect(report).not.toMatch(new RegExp(`Fixture service|${FIXTURE_KEY}|script:plain|sk-e2e`))
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-cancel-closes-the-socket] an integration that leaves its stream cancels the call, and the fixture sees the socket close before the answer was over', async () => {
  server.queue('hang')
  const before = server.closedEarly()
  const left = await run.chat(asker, 'x', { stopAfter: 1 })
  expect(left.items).toEqual([text('Starting')])
  await server.waitClosed(before + 1)
  await expect.poll(async () => (await outcomesOf(page, id))['cancelled']).toBe(1)
  expect((await rowById(page, id))?.state, 'the person ending a call says nothing against the connection').toBe('connected')
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-usage-limit-walks-on-before-the-first-item] a spent balance walks on to the next provider before an item; after an item the failure is the answer and no other provider is asked', async () => {
  await run.reset()
  server.requests.length = 0
  server.queue('quota')
  const walked = await run.chat(asker, 'script:plain')
  expect(walked.items, 'the second provider answered').toEqual([text('Hello'), text(', '), text('world')])
  expect(walked.error).toBeNull()
  expect(server.requests, 'the connected model was asked once, and not again').toHaveLength(1)
  expect((await modelWhen(run, 'a', (state) => state.started.length === 1)).started).toEqual(['respond'])
  expect(await rowById(page, id)).toMatchObject({ state: 'usage-limit', reason: 'usage-limit' })

  await run.reset()
  await answered()
  expect((await run.state('a')).started, 'it is asked first again and answers').toEqual([])
  expect((await rowById(page, id))?.state).toBe('connected')

  server.queue('stream-error')
  const broken = await run.chat(asker, 'script:plain')
  expect(broken.items, 'what was read stays read').toEqual([text('Starting')])
  expect(broken.final).toBeNull()
  expect(broken.error).toBe('unavailable')
  expect((await run.state('a')).started, 'a stream already begun is never taken over').toEqual([])
  expect(await rowById(page, id)).toMatchObject({ state: 'failing', reason: 'connection' })
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-remove-takes-everything-away] removing the connection deletes its key and description, and the next call is answered by the scripted model', async () => {
  await removeConnection(page, id)
  expect(await rows(page)).toEqual([])
  expect(await allStored(page)).not.toContain(id)
  await run.reset()
  server.requests.length = 0
  await answered()
  expect(server.requests, 'the removed connection is not asked').toEqual([])
  expect((await modelWhen(run, 'a', (state) => state.started.length === 1)).started).toEqual(['respond'])
}, QA_TEST_TIMEOUT_MS)
