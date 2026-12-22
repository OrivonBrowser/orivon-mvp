// A connection to Anthropic in the real shell, against a fixture of its Messages format (test/integrations/model-server.ts) reached at the service's own
// name, as e2e-model-providers-kinds does. A Claude model the library's catalogue marks as thinking adaptively is asked to think with its summary shown,
// and the summary the fixture streams reaches the integration that asked as `reasoning` items before the text; a model the catalogue does not mark is
// asked as before, with no thinking in the request and no reasoning in the answer. In a conversation with an id, the signed thinking of a step is given
// back to the model that wrote it at the next step, and to no other model or conversation; the integration never sees the signature, and orivon://report
// says, in counts, how many calls gave thinking back beside how each ended and what is kept. A thinking block the service sends with none of its words, or
// redacts, reaches the integration as one reasoning item with no text. The model and the effort the person chooses for the connection are what a call that names no model
// runs and the effort it is asked at (`output_config.effort` of the request, and nothing else of the thinking changes), for a model that thinks adaptively and no other. (A second caller that writes the
// same id is proven apart in the unit specs: every site this spec opens reaches the model through the one asker integration, which is the caller the router names.)
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-model-providers-thinking.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { LedgerEntry } from '../../src/main/standards/model-providers/call-ledger.js'
import type { ModelStatus } from '../../src/main/standards/model-providers/model-service.js'
import { selfSigned } from '../support/self-signed.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { readReportPreview } from '../support/report-preview.js'
import { startModelServer } from './model-server.js'
import type { ModelServer } from './model-server.js'
import { FIXTURE_KEY, KEYRING_ENV, addConnection, hook, placeFirst, profileFile } from './model-provider-support.js'
import { modelsRequest, openModels, rowListed } from './models-page-support.js'
import { profileOf } from '../web3/app-update-support.js'
import { launchModels } from './model-support.js'
import type { ModelRun } from './model-support.js'

const HOST = 'api.anthropic.com'
/** A model the library's catalogue marks as thinking adaptively, and one it names without that mark (it thinks only with a budget, which is never sent). */
const THINKS = 'claude-sonnet-5-5'
const PLAIN = 'claude-sonnet-4-5'
/** A model it marks as thinking adaptively but not as taking the service's binding controls: its thinking is shown and never given back. */
const UNBOUND = 'claude-opus-4-8'
const SIGNATURE = 'fixture-signature'

let dir: string
let server: ModelServer
let run: ModelRun
let connectionId = ''
let asker: Awaited<ReturnType<ModelRun['consumer']>>

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-model-thinking-e2e-'))
  const certificate = selfSigned(dir, [HOST])
  server = await startModelServer({ flavor: 'anthropic', key: FIXTURE_KEY, tls: certificate, models: [THINKS, PLAIN, UNBOUND] })
  run = await launchModels({
    env: KEYRING_ENV,
    args: [`--host-resolver-rules=${[`MAP ${HOST} 127.0.0.1:${String(server.port)}`, 'MAP * ~NOTFOUND', 'EXCLUDE 127.0.0.1'].join(', ')}`, `--ignore-certificate-errors-spki-list=${certificate.spki}`]
  })
  asker = await run.consumer('model-asker')
  const connection = await addConnection(run.app, { kind: 'anthropic', name: 'Fixture thinking' }, FIXTURE_KEY)
  expect(connection.models.map((model) => model.id)).toEqual([THINKS, PLAIN, UNBOUND])
  connectionId = connection.id
  await placeFirst(run.app, connection.id)
}, 300_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await server?.close().catch(() => {})
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const calls = async (): Promise<readonly LedgerEntry[]> => await hook<readonly LedgerEntry[]>(run.app, 'calls')
const sent = (): Record<string, unknown> => JSON.parse(server.requests.at(-1)?.body ?? '{}') as Record<string, unknown>
const reasoning = (text: string): Record<string, unknown> => ({ type: 'reasoning', text })
const text = (value: string): Record<string, unknown> => ({ type: 'text', text: value })
const usage = { type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } }

it('[app:model-provider-adaptive-claude-model-asks-to-think-and-its-summary-is-read] A Claude model the library marks as thinking adaptively is asked for thinking whose summary is shown, with no effort, no budget and no way to switch it off, and the summary it streams reaches the integration as reasoning items, in order, before the text, while the record of the call holds none of it', async () => {
  server.requests.length = 0
  server.queue('thinking')
  const answer = await run.chat(asker, 'script:plain', { model: THINKS })
  expect(answer.error).toBeNull()
  expect(answer.items).toEqual([reasoning('Weighing '), reasoning('the two options.'), text('Hello'), text(', '), text('world'), usage])
  expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })

  expect(server.requests, 'one request, to the Messages endpoint').toHaveLength(1)
  expect(server.requests[0]).toMatchObject({ method: 'POST', model: THINKS, stream: true })
  expect(server.requests[0]?.path.split('?')[0]).toBe('/v1/messages')
  expect(sent().thinking).toEqual({ type: 'adaptive', display: 'summarized' })
  expect(sent().output_config, 'the model keeps its own effort').toBeUndefined()
  expect(server.requests[0]?.body).not.toMatch(/budget_tokens|disabled|block_binding/)
  expect(server.requests[0]?.headers['anthropic-beta'] ?? '').not.toMatch(/thinking-binding|mid-conversation/)

  expect(JSON.stringify(await calls()), 'the record holds no content, the summary included').not.toContain('Weighing')
  expect((await calls()).at(-1)).toMatchObject({ model: THINKS, outcome: 'end' })
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-thinking-the-service-does-not-send-is-one-reasoning-item-with-no-text] A step of a Claude model whose thinking block comes with none of its words, or redacted, reaches the integration as one reasoning item with no text before the text, and the signature or the opaque payload reaches nobody', async () => {
  for (const plan of ['thinking-withheld', 'thinking-redacted'] as const) {
    server.requests.length = 0
    server.queue(plan)
    const answer = await run.chat(asker, 'script:plain', { model: THINKS })
    expect(answer.error, plan).toBeNull()
    expect(answer.items, plan).toEqual([reasoning(''), text('Hello'), text(', '), text('world'), usage])
    expect(JSON.stringify(answer), plan).not.toMatch(/fixture-signature|fixture-opaque|redacted/i)
    expect((await calls()).at(-1), plan).toMatchObject({ model: THINKS, outcome: 'end' })
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-claude-model-without-adaptive-thinking-is-asked-as-before] A Claude model the library does not mark as thinking adaptively is sent with no thinking of any kind, and its answer carries no reasoning items', async () => {
  server.requests.length = 0
  const answer = await run.chat(asker, 'script:plain', { model: PLAIN })
  expect(answer.error).toBeNull()
  expect(answer.items).toEqual([text('Hello'), text(', '), text('world'), usage])
  expect(server.requests).toHaveLength(1)
  expect(server.requests[0]).toMatchObject({ model: PLAIN })
  expect(sent().thinking).toBeUndefined()
  expect(sent().output_config).toBeUndefined()
  expect(server.requests[0]?.body).not.toMatch(/thinking|budget_tokens|disabled/)
}, QA_TEST_TIMEOUT_MS)

const toolItem = { type: 'toolCall', id: 'toolu_1', name: 'get_time', arguments: '{"zone":"UTC"}' }
const asked = (prompt: string): Record<string, unknown> => ({ role: 'user', parts: [{ type: 'text', text: prompt }] })
/** The next request of a conversation as an integration writes it from what it was handed: the words and the call of the step, then the tool's answer. */
const afterStep = (prompt: string, items: ReadonlyArray<Record<string, any>>): string => JSON.stringify([
  asked(prompt),
  { role: 'assistant', parts: [{ type: 'text', text: items.filter((item) => item.type === 'text').map((item) => item.text).join('') }, ...items.filter((item) => item.type === 'toolCall')] },
  { role: 'tool', toolCallId: 'toolu_1', parts: [{ type: 'text', text: '12:00' }] }
])
const turns = (index: number): Array<Array<Record<string, any>>> => (JSON.parse(server.requests[index]?.body ?? '{}') as { messages: Array<{ role: string, content: Array<Record<string, any>> }> }).messages.filter((message) => message.role === 'assistant').map((message) => message.content)

it('[app:model-provider-signed-thinking-of-a-step-is-given-back-to-the-model-that-wrote-it] In a conversation with an id, the thinking a Claude model signed in one step is given back to that model at the next step of the same integration, as its own turn with the summary and the signature in the order they were sent and with the service told that a block it can no longer bind is dropped, and the integration is never handed the signature; a model whose thinking is not bound, and a turn the integration changed, are sent as history', async () => {
  server.requests.length = 0
  server.queue('thinking-tool')
  const first = await run.chat(asker, 'What time is it?', { model: THINKS, tool: true, conversationId: 'think-3-a' })
  expect(first.error).toBeNull()
  expect(first.items).toEqual([reasoning('Weighing '), reasoning('the two options.'), text('Let me '), text('look.'), toolItem, usage])
  expect(JSON.stringify(first), 'the integration is handed no signature').not.toContain(SIGNATURE)
  expect(sent().thinking, 'nothing to give back at the first step').toEqual({ type: 'adaptive', display: 'summarized' })

  const second = await run.chat(asker, 'What time is it?', { model: THINKS, tool: true, conversationId: 'think-3-a', input: afterStep('What time is it?', first.items) })
  expect(second.error).toBeNull()
  expect(JSON.stringify(second)).not.toContain(SIGNATURE)
  expect(turns(1), 'the thinking block first, signed, then the words and the call').toEqual([[
    { type: 'thinking', thinking: 'Weighing the two options.', signature: SIGNATURE },
    { type: 'text', text: 'Let me look.' },
    { type: 'tool_use', id: 'toolu_1', name: 'get_time', input: { zone: 'UTC' } }
  ]])
  expect(sent().thinking).toEqual({ type: 'adaptive', display: 'summarized', block_binding: { prefix_mismatch_behavior: 'drop_block' } })
  expect(sent().output_config, 'the model keeps its own effort').toBeUndefined()
  expect(server.requests[1]?.headers['anthropic-beta']).toContain('thinking-binding-controls-2026-08-01')
  expect(server.requests[1]?.body).not.toMatch(/input_transformations/)
  expect(JSON.stringify(await calls()), 'the record holds none of it').not.toMatch(/Weighing|fixture-signature/)

  server.requests.length = 0
  const changed = first.items.map((item) => item.text === 'look.' ? { ...item, text: 'check.' } : item)
  await run.chat(asker, 'What time is it?', { model: THINKS, tool: true, conversationId: 'think-3-a', input: afterStep('What time is it?', changed) })
  expect(turns(0)[0]?.map((block) => block.type), 'a turn the integration changed is history').toEqual(['text', 'tool_use'])
  expect(server.requests[0]?.body).not.toContain(SIGNATURE)
  expect(server.requests[0]?.headers['anthropic-beta'] ?? '').not.toContain('thinking-binding-controls')

  server.requests.length = 0
  server.queue('thinking-tool')
  const unbound = await run.chat(asker, 'What time is it?', { model: UNBOUND, tool: true, conversationId: 'think-3-b' })
  expect(unbound.items.map((item) => item.type)).toEqual(['reasoning', 'reasoning', 'text', 'text', 'toolCall', 'usage'])
  await run.chat(asker, 'What time is it?', { model: UNBOUND, tool: true, conversationId: 'think-3-b', input: afterStep('What time is it?', unbound.items) })
  expect(turns(1)[0]?.map((block) => block.type), 'a model whose thinking is not bound is sent no thinking block').toEqual(['text', 'tool_use'])
  expect(server.requests[1]?.body).not.toMatch(/signature|block_binding/)
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-signed-thinking-is-kept-only-for-a-conversation-with-an-id] A call that names no conversation id keeps nothing of the thinking its model signed, so the next request of the integration is sent as history', async () => {
  server.requests.length = 0
  server.queue('thinking-tool')
  const first = await run.chat(asker, 'What time is it?', { model: THINKS, tool: true })
  expect(first.error).toBeNull()
  await run.chat(asker, 'What time is it?', { model: THINKS, tool: true, input: afterStep('What time is it?', first.items) })
  expect(turns(1)[0]?.map((block) => block.type)).toEqual(['text', 'tool_use'])
  expect(server.requests[1]?.body).not.toContain(SIGNATURE)
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-report-states-the-thinking-given-back] orivon://report states, for the connection, how many calls gave thinking back and how many turns they gave beside how each call ended, a call that failed included, and how much is kept, in counts and none of the thinking, a signature or a conversation', async () => {
  server.requests.length = 0
  server.queue('thinking-tool')
  const first = await run.chat(asker, 'What time is it?', { model: THINKS, tool: true, conversationId: 'think-3-report' })
  expect(first.error).toBeNull()
  server.queue('auth')
  const failed = await run.chat(asker, 'What time is it?', { model: THINKS, tool: true, conversationId: 'think-3-report', input: afterStep('What time is it?', first.items) })
  expect(failed.error, 'the service refused the key').not.toBeNull()
  expect(turns(1)[0]?.[0]?.type, 'the refused request carried the thinking of the step before').toBe('thinking')
  const entries = await calls()
  expect(entries.at(-1)).toMatchObject({ outcome: 'auth', thinkingGiven: 1 })
  const expected: Record<string, { calls: number, turns: number }> = {}
  for (const entry of entries) {
    const outcome = (expected[entry.outcome] ??= { calls: 0, turns: 0 })
    if (entry.thinkingGiven !== undefined) { outcome.calls += 1; outcome.turns += entry.thinkingGiven }
  }

  await run.chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => run.app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  const page = run.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await page.waitForSelector('#report-what')
  let readings: Array<Record<string, any>> = []
  expect(await waitFor(async () => {
    const { report } = await readReportPreview<{ diagnostics?: { models?: Array<Record<string, any>> } | null }>(page)
    readings = report?.diagnostics?.models ?? []
    return readings.some((reading) => reading['kind'] === 'anthropic' && reading['thinking'] !== undefined)
  })).toBe(true)
  const thinking = readings.find((reading) => reading['kind'] === 'anthropic')?.['thinking']
  expect(thinking.given, 'every way a call ended, with what each gave back').toEqual(expected)
  expect(thinking.given.auth, 'the call that failed gave its one turn back').toEqual({ calls: 1, turns: 1 })
  expect(thinking.given.end.turns, 'the answered calls of the other tests gave theirs').toBeGreaterThanOrEqual(1)
  expect(thinking.held.conversations).toBeGreaterThanOrEqual(1)
  expect(thinking.held.turns).toBeGreaterThanOrEqual(1)
  expect(thinking.held.bytes).toBeGreaterThan(0)
  expect(JSON.stringify(readings), 'counts only').not.toMatch(new RegExp(`${SIGNATURE}|Weighing|think-3|What time`))
}, QA_TEST_TIMEOUT_MS)

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']
const choose = async (page: Page, body: Record<string, unknown>): Promise<unknown> => await modelsRequest(page, { type: 'choose', connectionId, ...body })
const statusOf = async (): Promise<ModelStatus | undefined> => (await hook<readonly ModelStatus[]>(run.app, 'statuses')).find((each) => each.kind === 'anthropic')

it('[app:model-provider-model-and-effort-chosen-are-what-a-call-runs] The model and the effort the person chooses for an API-key connection are what a call that names no model is sent with, as the service\'s own effort setting for a model that thinks adaptively, a call that names a model still gets it, a model that takes no effort is never sent one, and the report says the level and counts the calls without naming a model', async () => {
  const page = await openModels(run)
  const row = await rowListed(page, connectionId)
  expect(row.models.map((model) => [model.id, model.effortLevels]), 'a model that thinks adaptively takes the levels, any other none').toEqual([[THINKS, LEVELS], [PLAIN, []], [UNBOUND, LEVELS]])
  expect(row.choice).toMatchObject({ model: null, effort: null, defaultModel: THINKS, modelListed: true, effortListed: true })
  expect(await choose(page, { model: 'gpt-9' })).toMatchObject({ ok: false, reason: 'unknown-model' })
  expect(await choose(page, { model: PLAIN, effort: 'high' }), 'a model that takes none').toMatchObject({ ok: false, reason: 'no-effort' })
  expect(await choose(page, { effort: 'turbo' })).toMatchObject({ ok: false, reason: 'invalid-request' })
  expect(await modelsRequest(page, { type: 'choose', connectionId: 'gone', model: THINKS })).toMatchObject({ ok: false, reason: 'unknown-connection' })
  expect((await rowListed(page, connectionId)).choice, 'a refusal changes nothing').toMatchObject({ model: null, effort: null })
  const before = await statusOf()

  expect(await choose(page, { model: UNBOUND, effort: 'max' })).toEqual({ ok: true })
  expect((await rowListed(page, connectionId)).choice).toMatchObject({ model: UNBOUND, effort: 'max', modelListed: true, effortListed: true })
  expect(profileFile(profileOf(run.app), 'model-connections.json'), 'the choice is kept with the connection').toMatch(/"effort":\s*"max"/)

  server.requests.length = 0
  const unnamed = await run.chat(asker, 'script:plain')
  expect(unnamed.error).toBeNull()
  expect(server.requests[0], 'the chosen model').toMatchObject({ model: UNBOUND, stream: true })
  expect(sent().output_config, 'the service\'s own effort setting, and nothing else of the request changes').toEqual({ effort: 'max' })
  expect(sent().thinking).toEqual({ type: 'adaptive', display: 'summarized' })
  expect(server.requests[0]?.body).not.toMatch(/budget_tokens|disabled|block_binding|input_transformations/)
  expect(server.requests[0]?.headers['anthropic-beta'] ?? '', 'no binding control is asked for by an effort').not.toMatch(/thinking-binding|mid-conversation/)
  expect((await calls()).at(-1)).toMatchObject({ model: UNBOUND, outcome: 'end' })

  server.requests.length = 0
  expect((await run.chat(asker, 'script:plain', { model: THINKS })).error).toBeNull()
  expect(server.requests[0], 'a call that names a model keeps it').toMatchObject({ model: THINKS })
  expect(sent().output_config, 'and is asked at the chosen effort when that model takes it').toEqual({ effort: 'max' })

  server.requests.length = 0
  expect((await run.chat(asker, 'script:plain', { model: PLAIN })).error).toBeNull()
  expect(server.requests[0]).toMatchObject({ model: PLAIN })
  expect(sent().output_config, 'a model that takes none is sent none').toBeUndefined()
  expect(server.requests[0]?.body).not.toMatch(/thinking|effort/)

  const during = await statusOf()
  expect(during?.choice).toEqual({ model: 'listed', effort: 'max' })
  expect(during?.efforts, 'the calls counted by the effort they were asked with').toEqual({ ...before?.efforts, max: (before?.efforts?.['max'] ?? 0) + 2, none: (before?.efforts?.['none'] ?? 0) + 1 })
  expect(during?.effortsDropped, 'one asked of a model that takes none').toBe((before?.effortsDropped ?? 0) + 1)
  expect(JSON.stringify(during), 'the report holds a level and counts, never the model chosen').not.toContain(UNBOUND)

  expect(await choose(page, { model: PLAIN }), 'a model that takes none: the effort goes, the choice is kept').toEqual({ ok: true })
  expect((await rowListed(page, connectionId)).choice).toMatchObject({ model: PLAIN, effort: null })
  server.requests.length = 0
  expect((await run.chat(asker, 'script:plain')).error).toBeNull()
  expect(server.requests[0]).toMatchObject({ model: PLAIN })
  expect(sent().output_config).toBeUndefined()

  expect(await choose(page, { model: null, effort: null })).toEqual({ ok: true })
  expect(profileFile(profileOf(run.app), 'model-connections.json')).not.toMatch(/"effort"/)
  server.requests.length = 0
  expect((await run.chat(asker, 'script:plain')).error).toBeNull()
  expect(server.requests[0], 'cleared, the first model the connection lists').toMatchObject({ model: THINKS })
  expect(sent().output_config, 'and the model keeps its own effort').toBeUndefined()
  expect((await statusOf())?.choice).toEqual({ model: 'none', effort: 'default' })
  await page.close()
}, QA_TEST_TIMEOUT_MS)
