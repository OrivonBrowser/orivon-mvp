// Each kind of connection of the AI models package in the real shell, against a fixture that speaks its service's wire format (test/integrations/model-server.ts). A hosted service is
// reached at the address the package has for it (a test stand-in serves those names on loopback, with one certificate for them all), and Ollama at the loopback
// address the person gives. A connection of each kind is added on the package's page, which checks it with the service's model list first; it lists the models with their limits, streams an answer to an integration, and tells the report what it is. A wrong key is
// refused at the add and leaves nothing behind.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/models/e2e/e2e-model-providers-kinds.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { selfSigned } from '../../../../test/support/self-signed.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { startModelServer } from '../../../../test/integrations/model-server.js'
import type { Flavor, ModelServer } from '../../../../test/integrations/model-server.js'
import { launchModels } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'
import { FIXTURE_KEY, KEYRING_ENV, addConnection, allStored, askAllowing, connectionsPage, outcomesOf, placePackageFirst, removeConnection, reportText, rowById, rows, stored, tryConnection } from './models-package-support.js'

type Header = Readonly<Record<string, string | undefined>>
interface Limits { readonly contextTokens: number, readonly outputTokens: number, readonly tools: boolean, readonly images: boolean }
interface Kind {
  readonly kind: Exclude<Flavor, 'openai-compatible'>
  /** The name of the service the browser reaches it at; empty for a server of the person's own. */
  readonly host: string
  /** Where the fixture takes a chat request, and where it takes the list. */
  readonly chat: string
  readonly list: string
  /** The header the service reads the key from. */
  readonly key: (headers: Header) => string | undefined
  /** The models of the fixture's list that answer a conversation, and the limits the connection must hold for the first. */
  readonly listed: readonly string[]
  readonly limits: Limits
}

const bearer = (headers: Header): string | undefined => headers.authorization?.replace(/^Bearer /, '')
const KINDS: readonly Kind[] = [
  { kind: 'openai', host: 'api.openai.com', chat: '/v1/responses', list: '/v1/models', key: bearer, listed: ['gpt-4o', 'gpt-4o-mini'], limits: { contextTokens: 128000, outputTokens: 16384, tools: true, images: true } },
  { kind: 'anthropic', host: 'api.anthropic.com', chat: '/v1/messages', list: '/v1/models', key: (headers) => headers['x-api-key'], listed: ['claude-sonnet-4-5'], limits: { contextTokens: 200000, outputTokens: 64000, tools: true, images: true } },
  { kind: 'gemini', host: 'generativelanguage.googleapis.com', chat: '/v1beta/openai/chat/completions', list: '/v1beta/models', key: (headers) => headers['x-goog-api-key'] ?? bearer(headers), listed: ['gemini-2.5-flash'], limits: { contextTokens: 1048576, outputTokens: 65536, tools: true, images: true } },
  { kind: 'xai', host: 'api.x.ai', chat: '/v1/responses', list: '/v1/models', key: bearer, listed: ['grok-4.3'], limits: { contextTokens: 1000000, outputTokens: 30000, tools: true, images: true } },
  { kind: 'openrouter', host: 'openrouter.ai', chat: '/api/v1/chat/completions', list: '/api/v1/models', key: bearer, listed: ['vendor/tools-model'], limits: { contextTokens: 190000, outputTokens: 16000, tools: true, images: true } },
  { kind: 'ollama', host: '', chat: '/v1/chat/completions', list: '/api/tags', key: bearer, listed: ['llama3.2:latest'], limits: { contextTokens: 131072, outputTokens: 4096, tools: true, images: false } }
]

const KINDS_BY_NAME = Object.fromEntries(KINDS.map((each) => [each.kind, each])) as Record<Kind['kind'], Kind>
const WRONG_KEY = 'sk-e2e-wrong-0123456789'
let dir: string
let run: ModelRun
let asker: Awaited<ReturnType<ModelRun['consumer']>>
let page: Page
const servers = new Map<string, ModelServer>()
let growing: ModelServer
const growingModels = ['one']

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-model-kinds-e2e-'))
  const hosted = KINDS.filter((each) => each.host !== '')
  const certificate = selfSigned(dir, hosted.map((each) => each.host))
  for (const each of KINDS) servers.set(each.kind, await startModelServer(each.host === '' ? { flavor: each.kind } : { flavor: each.kind, key: FIXTURE_KEY, tls: certificate }))
  growing = await startModelServer({ models: growingModels })
  run = await launchModels({ env: KEYRING_ENV, standIns: { dir, certificate, hosts: Object.fromEntries(hosted.map((each) => [each.host, servers.get(each.kind)?.port ?? 0])) } })
  asker = await run.consumer('model-asker')
  page = await connectionsPage(run.app)
  await placePackageFirst(run.app)
}, 300_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await Promise.all([...servers.values(), growing].map(async (server) => { await server?.close().catch(() => {}) }))
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const text = (value: string): Record<string, unknown> => ({ type: 'text', text: value })
const kept = async (id: string): Promise<{ models: Array<{ id: string } & Limits> } | undefined> => (JSON.parse(await stored(page, 'connections') || '{"connections":[]}') as { connections: Array<{ id: string, models: Array<{ id: string } & Limits> }> }).connections.find((each) => each.id === id)
const requestsTo = (server: ModelServer, path: string): ModelServer['requests'] => server.requests.filter((request) => request.path.split('?')[0] === path)

/** What every kind must do: be checked and listed, answer an integration, and be in the report. */
async function connectsListsAndStreams (spec: Kind): Promise<void> {
  const label = spec.kind
  const server = servers.get(spec.kind) as ModelServer
  const request = spec.host === '' ? { kind: spec.kind, name: 'Fixture Ollama', baseUrl: server.baseUrl } : { kind: spec.kind, name: `Fixture ${label}` }
  const key = spec.host === '' ? undefined : FIXTURE_KEY

  server.requests.length = 0
  const connection = await addConnection(run.app, page, { ...request, ...(key === undefined ? {} : { key }) })
  expect(connection).toMatchObject({ kind: spec.kind, billing: spec.host === '' ? 'none' : 'per-request', local: spec.host === '', state: 'connected' })
  expect(connection.choice.models.map((model) => model.id), 'the models that answer a conversation, and none that do not').toEqual(spec.listed)
  const listRequests = requestsTo(server, spec.list)
  expect(listRequests, 'one list request checked the connection').toHaveLength(1)
  expect(listRequests[0]?.method).toBe('GET')
  if (key !== undefined) {
    expect(spec.key(listRequests[0]?.headers ?? {})).toBe(key)
    expect(listRequests[0]?.path, 'the key is not in the address').not.toContain(key)
  }
  expect((await kept(connection.id))?.models[0], 'the real limits of the first model').toMatchObject({ id: spec.listed[0], ...spec.limits })

  server.requests.length = 0
  const answer = await run.chat(asker, 'script:plain', { model: spec.listed[0] })
  expect(answer.error).toBeNull()
  expect(answer.items.filter((item) => item.type === 'text')).toEqual([text('Hello'), text(', '), text('world')])
  expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
  expect(server.requests, 'one request, to the chat endpoint, and no list per call').toHaveLength(1)
  expect(server.requests[0]).toMatchObject({ method: 'POST', model: spec.listed[0], stream: true })
  expect(server.requests[0]?.path.split('?')[0]).toBe(spec.chat)
  if (key !== undefined) expect(spec.key(server.requests[0]?.headers ?? {})).toBe(key)
  expect((await run.state('a')).started, 'the scripted model was not asked').toEqual([])
  expect(await rowById(page, connection.id)).toMatchObject({ calls: 1, inputTokens: 10, outputTokens: 4 })
  expect(await outcomesOf(page, connection.id)).toEqual({ end: 1 })

  const report = await reportText(run.app)
  expect(report, 'the report states the kind').toContain(`"${spec.kind}"`)
  expect(report).not.toMatch(new RegExp(`${FIXTURE_KEY}|Fixture ${label}|${spec.listed[0]?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') ?? ''}`))
  await removeConnection(page, connection.id)
}

it('[app:model-provider-openai-connects-lists-and-streams] An OpenAI connection is checked with the service\'s own model list, lists the models that answer a conversation with their real limits, streams an answer to an integration with the key the way the service takes it, and is in the report by its kind', async () => { await connectsListsAndStreams(KINDS_BY_NAME.openai) }, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-anthropic-connects-lists-and-streams] An Anthropic connection is checked with the service\'s own model list, lists the models that answer a conversation with their real limits, streams an answer to an integration with the key the way the service takes it, and is in the report by its kind', async () => { await connectsListsAndStreams(KINDS_BY_NAME.anthropic) }, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-gemini-connects-lists-and-streams] A Google Gemini connection is checked with the service\'s own model list, lists the models that answer a conversation with their real limits, streams an answer to an integration with the key the way the service takes it, and is in the report by its kind', async () => { await connectsListsAndStreams(KINDS_BY_NAME.gemini) }, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-xai-connects-lists-and-streams] An xAI connection is checked with the service\'s own model list, lists the models that answer a conversation with their real limits, streams an answer to an integration with the key the way the service takes it, and is in the report by its kind', async () => { await connectsListsAndStreams(KINDS_BY_NAME.xai) }, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-openrouter-connects-lists-and-streams] An OpenRouter connection is checked with the service\'s own model list, lists the models that answer a conversation with their real limits, streams an answer to an integration with the key the way the service takes it, and is in the report by its kind', async () => { await connectsListsAndStreams(KINDS_BY_NAME.openrouter) }, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-ollama-connects-lists-and-streams] An Ollama connection is checked with the service\'s own model list, lists the models that answer a conversation with their real limits, streams an answer to an integration with the key the way the service takes it, and is in the report by its kind', async () => { await connectsListsAndStreams(KINDS_BY_NAME.ollama) }, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-wrong-key-is-refused-at-add] a key the service refuses, an address that is not a server and a plan\'s sign-in token are each told at once, in the words of the failure, and nothing is kept: no connection, no key, no row', async () => {
  const before = (await rows(page)).length
  for (const spec of KINDS.filter((each) => each.host !== '')) {
    const server = servers.get(spec.kind) as ModelServer
    server.requests.length = 0
    expect(await tryConnection(run.app, page, { kind: spec.kind, name: `Wrong ${spec.kind}`, key: WRONG_KEY }), spec.kind).toMatchObject({ ok: false, reason: 'check-failed', words: 'the provider did not accept the sign-in or the key' })
    expect(server.requests, 'one list request, and no retry').toHaveLength(1)
  }
  expect(await tryConnection(run.app, page, { kind: 'ollama', name: 'Nothing there', baseUrl: 'http://127.0.0.1:9/v1' })).toMatchObject({ ok: false, reason: 'check-failed' })
  const anthropic = servers.get('anthropic') as ModelServer
  anthropic.requests.length = 0
  expect(await tryConnection(run.app, page, { kind: 'anthropic', name: 'Plan token', key: 'sk-ant-oat01-0123456789' })).toMatchObject({ ok: false, reason: 'bad-key' })
  expect(anthropic.requests, 'the token was not sent anywhere').toEqual([])
  expect(await tryConnection(run.app, page, { kind: 'openai', name: 'Elsewhere', baseUrl: 'https://api.example.test/v1', key: FIXTURE_KEY })).toMatchObject({ ok: false, reason: 'invalid' })

  expect(await rows(page)).toHaveLength(before)
  const held = await allStored(page)
  for (const secret of [WRONG_KEY, 'sk-ant-oat01', 'Wrong ', 'Plan token']) expect(held, `${secret} was not kept`).not.toContain(secret)
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-model-list-is-refreshed-never-per-call] the models a connection lists are asked for when it is added and again when the browser refreshes them, and a call to the connection never asks the service for them', async () => {
  const connection = await addConnection(run.app, page, { kind: 'openai-compatible', name: 'Growing server', baseUrl: growing.baseUrl })
  expect(connection.choice.models.map((model) => model.id)).toEqual(['one'])
  const listings = (): number => growing.requests.filter((request) => request.method === 'GET').length
  expect(listings()).toBe(1)

  expect((await run.chat(asker, 'script:plain', { model: 'one' })).final?.stopReason).toBe('end')
  expect((await run.chat(asker, 'script:plain', { model: 'one' })).final?.stopReason).toBe('end')
  expect(listings(), 'two calls asked the service for no list').toBe(1)

  growingModels.push('two')
  expect((await askAllowing(run.app, page, { type: 'check', connection: connection.id })).ok).toBe(true)
  expect(listings()).toBe(2)
  expect((await rowById(page, connection.id))?.choice.models.map((model) => model.id)).toEqual(['one', 'two'])
  expect((await kept(connection.id))?.models.map((model) => model.id)).toEqual(['one', 'two'])
  expect((await run.chat(asker, 'script:plain', { model: 'two' })).final?.stopReason, 'the model the refresh found answers').toBe('end')
  expect(listings()).toBe(2)
  await removeConnection(page, connection.id)
}, QA_TEST_TIMEOUT_MS)
