// A person signs in with ChatGPT in a tab and the plan answers LLM_0_1 in the real shell. A fixture speaks for both services of the plan over https on a port the
// test's resolver maps their names to (test/integrations/plan-server.ts): the sign-in service and the Responses route. The sign-in is started through the test
// build's hook, which opens the page in a tab as the button will, and the integration `asker` of test/apps/integrations/scripted-model/ reads the answer.
//
// What it proves: the code of the sign-in is taken from the tab before it is requested, so the port the redirect names is never connected to; the plan is asked
// with the access token the service issued, renewed once when it had run out, and with none of the fields the route rejects, nothing stored and the instructions
// not sent as a `system` item, and the output limit a request names kept on the stream; the id a caller gives its conversation reaches the route only as a key of that caller; a spent plan is paused, before the first item and after it, and the call walks on without spending a per-request balance; a spent
// refresh token is "needs sign-in" until the person signs in again as the same client; removing the connection revokes the refresh token before it is deleted.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-model-providers-plan.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { LedgerEntry } from '../../src/main/standards/model-providers/call-ledger.js'
import type { ConnectResult, ConnectionView, ModelStatus } from '../../src/main/standards/model-providers/model-service.js'
import { PLAN_MODELS } from '../../src/main/standards/model-providers/plan-connection.js'
import { REJECTED_FIELDS } from '../../src/main/standards/model-providers/plan-request.js'
import { selfSigned } from '../support/self-signed.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { profileOf } from '../web3/app-update-support.js'
import { startModelServer } from './model-server.js'
import type { ModelServer } from './model-server.js'
import { KEYRING_ENV, FIXTURE_KEY, addConnection, connectionTo, hook, placeFirst, profileFile } from './model-provider-support.js'
import { launchModels, modelWhen } from './model-support.js'
import type { ModelRun } from './model-support.js'
import { API_HOST, AUTH_HOST, CALLBACK_PORT, startPlanServer } from './plan-server.js'
import type { PlanServer } from './plan-server.js'

const MODELS_HOST = 'models.fixture.test'
let dir: string
let plan: PlanServer
let paid: ModelServer
let run: ModelRun
let asker: Awaited<ReturnType<ModelRun['consumer']>>
let perRequest: ConnectionView
let connection: ConnectionView

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-model-plan-e2e-'))
  const certificate = selfSigned(dir, [AUTH_HOST, API_HOST, MODELS_HOST])
  plan = await startPlanServer(certificate)
  paid = await startModelServer({ tls: certificate, host: MODELS_HOST })
  // The first access token is issued already spent, so the first call has to renew it.
  plan.auth.expiresIn = 1
  run = await launchModels({
    env: KEYRING_ENV,
    args: [
      `--host-resolver-rules=MAP ${AUTH_HOST} 127.0.0.1:${String(plan.port)}, MAP ${API_HOST} 127.0.0.1:${String(plan.port)}, MAP ${MODELS_HOST} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
      `--ignore-certificate-errors-spki-list=${certificate.spki}`
    ]
  })
  perRequest = await addConnection(run.app, connectionTo(paid.baseUrl), FIXTURE_KEY)
  await placeFirst(run.app, perRequest.id)
  asker = await run.consumer('model-asker')
}, 300_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await plan?.close().catch(() => {})
  await paid?.close().catch(() => {})
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const text = (value: string): Record<string, unknown> => ({ type: 'text', text: value })
const calls = async (): Promise<readonly LedgerEntry[]> => await hook<readonly LedgerEntry[]>(run.app, 'calls')
const stateOf = async (id: string): Promise<ConnectionView | undefined> => (await hook<readonly ConnectionView[]>(run.app, 'connections')).find((each) => each.id === id)
const statusOfPlan = async (): Promise<ModelStatus | undefined> => (await hook<readonly ModelStatus[]>(run.app, 'statuses')).find((each) => each.kind === 'chatgpt-plan')
const hello = [text('Hello'), text(', '), text('world')]

it('[app:model-plan-sign-in-takes-the-code-from-the-tab] signing in with ChatGPT opens the service in a tab, takes the code from the tab\'s own redirect before it is requested, so the port it names is never connected to, and keeps the plan as a connection paid by subscription', async () => {
  const before = await tabIds(run.chrome)
  const result = await hook<ConnectResult>(run.app, 'connectChatGpt')
  if (!result.ok) throw new Error(`the sign-in did not complete: ${JSON.stringify(result)}`)
  connection = result.connection
  expect(connection).toMatchObject({ kind: 'chatgpt-plan', name: 'ChatGPT plan', billing: 'subscription', local: false, state: 'connected' })
  expect(connection.models.map((model) => model.id)).toEqual(PLAN_MODELS.map((model) => model.id))

  expect(plan.authRequests, 'the tab loaded the service\'s page').toContain('GET /api/accounts/authorize')
  expect(plan.authRequests.filter((each) => each === 'GET /api/accounts/authorize'), 'once').toHaveLength(1)
  expect(plan.callbackConnections(), `nothing connected to port ${String(CALLBACK_PORT)}: the code came from the tab`).toBe(0)
  expect(await waitFor(async () => JSON.stringify(await tabIds(run.chrome)) === JSON.stringify(before)), 'the tab was closed').toBe(true)

  expect(plan.auth.authorizations).toHaveLength(1)
  const asked = plan.auth.authorizations[0]!
  expect(asked).toMatchObject({ clientId: 'dynamic_agent_client', agentNameHint: 'Orivon', redirectUri: `http://127.0.0.1:${String(CALLBACK_PORT)}/auth/callback`, resource: 'https://api.openai.com/v1', challengeMethod: 'S256' })
  expect(asked.hostId, 'the identity of the browser is a key thumbprint').toMatch(/^urn:ietf:params:oauth:jwk-thumbprint:sha-256:[A-Za-z0-9_-]{43}$/)
  expect(asked.scope.split(' ')).toEqual(expect.arrayContaining(['openid', 'offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct']))
  expect(plan.auth.tokenForms).toHaveLength(1)
  expect(plan.auth.tokenForms[0]).toMatchObject({ grant_type: 'authorization_code', client_id: plan.auth.issuedClient, redirect_uri: asked.redirectUri, resource: 'https://api.openai.com/v1' })
  expect(plan.auth.tokenForms[0]?.['code_verifier']).toBeTruthy()

  const profile = profileOf(run.app)
  expect(profileFile(profile, 'model-credentials.json'), 'the sign-in is kept in the vault').not.toBe('')
  for (const name of ['model-connections.json', 'model-calls.json'] as const) {
    expect(profileFile(profile, name), 'no token outside the vault').not.toMatch(/access-\d|refresh-\d|code-\d|jwk-thumbprint/)
  }
  await placeFirst(run.app, connection.id)
}, QA_TEST_TIMEOUT_MS)

it('[app:model-plan-answers-through-the-responses-route] the plan answers an integration through the Responses route with a renewed access token, store off and the answer streamed, none of the fields the route rejects and the instructions not sent as a system item', async () => {
  plan.auth.expiresIn = 3600
  plan.responses.seen.length = 0
  paid.requests.length = 0
  const renewed = plan.auth.refreshes.asked
  const answer = await run.chat(asker, 'script:plain')
  expect(answer.error).toBeNull()
  expect(answer.items.filter((item) => item.type === 'text')).toEqual(hello)
  expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
  expect(plan.auth.refreshes.asked - renewed, 'the spent access token was renewed once').toBe(1)
  expect(plan.responses.seen).toHaveLength(1)
  const sent = plan.responses.seen[0]!
  expect(sent).toMatchObject({ method: 'POST', path: '/v1/responses' })
  expect(sent.headers['authorization']).toBe(`Bearer ${plan.auth.lastAccess()}`)
  expect(sent.body).toMatchObject({ store: false, stream: true })
  expect(PLAN_MODELS.map((model) => model.id)).toContain(sent.body['model'])
  for (const field of REJECTED_FIELDS) expect(sent.body, `${field} is not sent`).not.toHaveProperty(field)
  const input = sent.body['input'] as ReadonlyArray<{ role?: string }>
  expect(input.some((item) => item.role === 'system'), 'no system item').toBe(false)
  expect(sent.body['instructions'], 'the instructions are where the route takes them').toContain('Answer briefly')
  expect(paid.requests, 'the per-request connection was not asked').toEqual([])
  expect((await run.state('a')).started, 'the scripted model was not asked').toEqual([])
  expect((await calls()).at(-1)).toMatchObject({ provider: connection.id, destination: 'https://api.openai.com', inputTokens: 10, outputTokens: 4, outcome: 'end' })
  expect(await stateOf(connection.id)).toMatchObject({ state: 'connected', reason: '' })

  const second = await run.chat(asker, 'script:plain')
  expect(second.final?.stopReason).toBe('end')
  expect(plan.auth.refreshes.asked - renewed, 'the renewed token is reused').toBe(1)
  expect(await statusOfPlan()).toMatchObject({ kind: 'chatgpt-plan', billing: 'subscription', state: 'connected', signIn: 'signed-in', calls: 2 })
  expect(JSON.stringify(await hook<readonly ModelStatus[]>(run.app, 'statuses'))).not.toMatch(/access-\d|refresh-\d|code-\d|jwk-thumbprint|oaiapp|Hello|script:plain/)

  // The route takes no output limit, so the provider keeps the one the request names: the stream is cut there, the call ends as `length`, and the route is still sent none.
  plan.responses.seen.length = 0
  const cut = await run.chat(asker, 'script:plain', { maxOutputTokens: 2 })
  expect(cut.error).toBeNull()
  expect(cut.items.filter((item) => item.type === 'text').map((item) => item.text).join('')).toBe('Hello,')
  expect(cut.final, 'the route sent "Hello" and ", ": 7 bytes, and a token can be one byte').toMatchObject({ stopReason: 'length', usage: { outputTokens: 7 } })
  expect(plan.responses.seen[0]!.body, 'max_output_tokens is not sent').not.toHaveProperty('max_output_tokens')
  expect((await calls()).at(-1)).toMatchObject({ provider: connection.id, outcome: 'length', outputTokens: 7 })
}, QA_TEST_TIMEOUT_MS)

it('[app:model-conversation-id-reaches-a-service-as-a-key-of-its-caller] the id a caller gives its conversation is never sent to a service as written: the route is sent one opaque key for it, the same on every call of the conversation and another for another conversation', async () => {
  plan.responses.seen.length = 0
  const first = await run.chat(asker, 'script:plain', { conversationId: 'talk-of-the-asker' })
  const again = await run.chat(asker, 'script:plain', { conversationId: 'talk-of-the-asker' })
  const other = await run.chat(asker, 'script:plain', { conversationId: 'another-talk' })
  for (const answer of [first, again, other]) expect(answer.error).toBeNull()
  const keys = plan.responses.seen.map((seen) => seen.body['prompt_cache_key'])
  expect(keys).toHaveLength(3)
  expect(keys[0]).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(keys[1], 'one caller and one conversation make one key').toBe(keys[0])
  expect(keys[2]).not.toBe(keys[0])
  expect(JSON.stringify(plan.responses.seen), 'neither the id nor the caller is on the wire').not.toMatch(/talk-of-the-asker|another-talk|scripted-model/)
}, QA_TEST_TIMEOUT_MS)

it('[app:model-plan-usage-limit-pauses-new-requests] a spent plan is marked "usage limit", asks nothing more until the person tries again, and the call walks on without spending a per-request balance, both before the first item and when the limit arrives in the stream', async () => {
  await run.reset()
  plan.responses.seen.length = 0
  plan.responses.queue('usage-limit')
  const walked = await run.chat(asker, 'script:plain')
  expect(walked.items, 'the scripted model answered').toEqual(hello)
  expect(plan.responses.seen).toHaveLength(1)
  expect(paid.requests, 'a per-request connection is not asked in place of a plan unless the person allows it').toEqual([])
  expect((await calls()).at(-1)).toMatchObject({ provider: connection.id, outcome: 'usage-limit' })
  expect(await stateOf(connection.id)).toMatchObject({ state: 'usage-limit', reason: 'usage-limit' })

  const paused = await run.chat(asker, 'script:plain')
  expect(paused.items).toEqual(hello)
  expect(plan.responses.seen, 'no request left while the plan is spent').toHaveLength(1)
  expect(paid.requests).toEqual([])

  await hook<void>(run.app, 'resume', connection.id)
  const again = await run.chat(asker, 'script:plain')
  expect(again.final?.stopReason).toBe('end')
  expect(plan.responses.seen, 'the person asking again sends one').toHaveLength(2)
  expect(await stateOf(connection.id)).toMatchObject({ state: 'connected', reason: '' })

  await run.reset()
  plan.responses.queue('usage-limit-in-stream')
  const broken = await run.chat(asker, 'script:plain')
  expect(broken.items, 'what was read stays read').toEqual([text('Starting')])
  expect(broken.final).toBeNull()
  expect(broken.error).toBe('unavailable')
  expect((await run.state('a')).started, 'a stream already begun is never taken over').toEqual([])
  expect((await calls()).at(-1)).toMatchObject({ provider: connection.id, outcome: 'usage-limit' })
  expect(await stateOf(connection.id)).toMatchObject({ state: 'usage-limit', reason: 'usage-limit' })
  await run.chat(asker, 'script:plain')
  expect(plan.responses.seen, 'the limit that came in the stream pauses new requests too').toHaveLength(3)
  await hook<void>(run.app, 'resume', connection.id)
}, QA_TEST_TIMEOUT_MS)

it('[app:model-plan-needs-sign-in-when-the-refresh-is-spent] a plan whose refresh token the service no longer takes is "needs sign-in" and sends nothing, and signing in again as the same client makes it answer', async () => {
  await run.reset()
  plan.responses.seen.length = 0
  plan.auth.refresh = 'spent'
  plan.responses.queue('unauthorized')
  const refused = await run.chat(asker, 'script:plain')
  expect(refused.items, 'the next provider answered').toEqual(hello)
  expect(plan.responses.seen, 'the refused request was not repeated').toHaveLength(1)
  expect(await stateOf(connection.id)).toMatchObject({ state: 'needs-sign-in', reason: 'auth' })
  expect(await statusOfPlan()).toMatchObject({ state: 'needs-sign-in', signIn: 'signed-out' })

  await run.chat(asker, 'script:plain')
  expect(plan.responses.seen, 'a signed-out plan is not asked').toHaveLength(1)

  plan.auth.refresh = 'ok'
  const result = await hook<ConnectResult>(run.app, 'signInAgain', connection.id)
  if (!result.ok) throw new Error(`the sign-in did not complete: ${JSON.stringify(result)}`)
  expect(plan.auth.authorizations).toHaveLength(2)
  expect(plan.auth.authorizations[1]?.clientId, 'the client the service issued is reused').toBe(plan.auth.issuedClient)
  expect(plan.callbackConnections()).toBe(0)
  expect(await stateOf(connection.id)).toMatchObject({ state: 'connected', reason: '' })
  await run.reset()
  const answered = await run.chat(asker, 'script:plain')
  expect(answered.final?.stopReason).toBe('end')
  expect(plan.responses.seen).toHaveLength(2)
  expect(await statusOfPlan()).toMatchObject({ state: 'connected', signIn: 'signed-in' })
}, QA_TEST_TIMEOUT_MS)

it('[app:model-plan-removal-revokes-the-refresh-token] removing the plan revokes its refresh token at the service and then deletes the sign-in, the row and the connection', async () => {
  const refresh = plan.auth.lastRefresh()
  expect(plan.auth.isLive(refresh)).toBe(true)
  const profile = profileOf(run.app)
  expect(profileFile(profile, 'model-connections.json')).toContain(connection.id)
  expect(await hook<boolean>(run.app, 'remove', connection.id)).toBe(true)
  expect(plan.auth.revoked, 'the service was told').toContain(refresh)
  expect(plan.auth.isLive(refresh), 'the token is dead there').toBe(false)
  expect(profileFile(profile, 'model-connections.json')).not.toContain(connection.id)
  expect(profileFile(profile, 'model-credentials.json')).not.toContain(connection.id)
  expect((await hook<readonly ConnectionView[]>(run.app, 'connections')).map((each) => each.id)).toEqual([perRequest.id])
  const rows = await run.app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrations: { entries: () => Array<{ id: string }> } }).__orivonDevIntegrations.entries().map((row) => row.id))
  expect(rows).not.toContain(`builtin:${connection.id}`)
  plan.responses.seen.length = 0
  await run.reset()
  const after = await run.chat(asker, 'script:plain')
  expect(after.final?.stopReason).toBe('end')
  expect(plan.responses.seen, 'the removed plan is not asked').toEqual([])
  expect(paid.requests, 'the next connection in the order answered').toHaveLength(1)
  expect((await modelWhen(run, 'a', () => true)).started).toEqual([])
}, QA_TEST_TIMEOUT_MS)
