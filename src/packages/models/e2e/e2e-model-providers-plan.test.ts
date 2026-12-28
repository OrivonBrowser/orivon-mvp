// A person signs in with ChatGPT on the AI models package's page and the plan answers LLM_0_1 in the real shell. A fixture speaks for both services of the plan over https (test/integrations/plan-server.ts): the
// sign-in service, which the tab loads and the package's sockets reach, and the Responses route. The sign-in is started on the package's page as a person starts it, the link it gives is pressed, and the
// integration `asker` of test/apps/integrations/scripted-model/ reads the answer.
//
// What it proves: the page's link opens the service in a tab whose redirect to the package's own listener carries the code, once; the plan is asked with the access token the service issued, renewed once when
// it had run out, and with none of the fields the route rejects, nothing stored and the instructions not sent as a `system` item, and the output limit a request names kept on the stream; the id a caller gives
// its conversation reaches the route only as a key of that caller; a spent plan is paused, before the first item and after it, and no per-request balance is spent; a spent refresh token is "needs sign-in"
// until the person signs in again as the same client; removing the connection revokes the refresh token before it is deleted.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/models/e2e/e2e-model-providers-plan.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { selfSigned } from '../../../../test/support/self-signed.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { startModelServer } from '../../../../test/integrations/model-server.js'
import type { ModelServer } from '../../../../test/integrations/model-server.js'
import { launchModels, modelWhen } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'
import { API_HOST, AUTH_HOST, CALLBACK_PORT, startPlanServer } from '../../../../test/integrations/plan-server.js'
import type { PlanServer } from '../../../../test/integrations/plan-server.js'
import { PLAN_MODELS } from '../plan/plan-connection.js'
import { PLAN_HIDDEN_TOKENS } from '../plan/plan-output.js'
import { REJECTED_FIELDS } from '../plan/plan-request.js'
import { FIXTURE_KEY, KEYRING_ENV, addConnection, allStored, askModels, connectionsPage, modelsState, openModelsPage, orderFirst, outcomesOf, placePackageFirst, removeConnection, reportText, rowById, rows, stored } from './models-package-support.js'

const PAID_HOST = 'api.anthropic.com'
let dir: string
let plan: PlanServer
let paid: ModelServer
let run: ModelRun
let asker: Awaited<ReturnType<ModelRun['consumer']>>
let page: Page
let perRequest = ''
let connection = ''

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-model-plan-e2e-'))
  const certificate = selfSigned(dir, [AUTH_HOST, API_HOST, PAID_HOST])
  plan = await startPlanServer(certificate)
  paid = await startModelServer({ flavor: 'anthropic', key: FIXTURE_KEY, tls: certificate })
  // The first access token is issued already spent, so the first call has to renew it.
  plan.auth.expiresIn = 1
  run = await launchModels({
    env: KEYRING_ENV,
    standIns: { dir, certificate, hosts: { [AUTH_HOST]: plan.port, [API_HOST]: plan.port, [PAID_HOST]: paid.port } },
    // The tab of the sign-in is Chromium's, which the resolver rules map to the fixture; the package's sockets take the stand-ins above.
    args: [`--host-resolver-rules=MAP ${AUTH_HOST} 127.0.0.1:${String(plan.port)}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, `--ignore-certificate-errors-spki-list=${certificate.spki}`]
  })
  asker = await run.consumer('model-asker')
  page = await connectionsPage(run.app)
  perRequest = (await addConnection(run.app, page, { kind: 'anthropic', name: 'Paid service', key: FIXTURE_KEY })).id
  await placePackageFirst(run.app)
}, 300_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await plan?.close().catch(() => {})
  await paid?.close().catch(() => {})
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const text = (value: string): Record<string, unknown> => ({ type: 'text', text: value })
const stateOf = async (id: string): Promise<unknown> => await rowById(page, id)

/** Presses the buttons of the package's page a person presses to sign in, `from` the row's button when the connection is signed in again, and waits for the tab's answer. */
async function signInOnThePage (from: string): Promise<void> {
  page = await openModelsPage(run.app)
  await page.getByRole('button', { name: from }).first().click()
  const sheet = page.locator('.sheet').last()
  if (from !== 'Sign in again') await sheet.locator('button.primary').first().click()
  const link = sheet.getByRole('link', { name: 'Open the sign-in page' })
  await link.click()
  expect(await waitFor(async () => (await askModels(page, { type: 'state' })).ok && (await modelsState(page)).signIn.status === 'done', 30_000), 'the sign-in finished').toBe(true)
}
const hello = [text('Hello'), text(', '), text('world')]

it('[app:model-plan-sign-in-takes-the-code-from-the-tab] signing in with ChatGPT opens the service in a tab from the page\'s link, takes the code from the redirect to the package\'s own listener, once, and keeps the plan as a connection paid by subscription', async () => {
  await signInOnThePage('Add your ChatGPT plan')
  const added = (await rows(page)).find((row) => row.id !== perRequest)
  connection = added?.id ?? ''
  expect(added).toMatchObject({ kind: 'chatgpt-plan', name: 'ChatGPT plan', billing: 'subscription', local: false, state: 'connected' })
  expect(added?.choice.models.map((model) => model.id)).toEqual(PLAN_MODELS.map((model) => model.id))

  expect(plan.authRequests, 'the tab loaded the service\'s page').toContain('GET /api/accounts/authorize')
  expect(plan.authRequests.filter((each) => each === 'GET /api/accounts/authorize'), 'once').toHaveLength(1)
  expect(plan.auth.authorizations).toHaveLength(1)
  const asked = plan.auth.authorizations[0]!
  expect(asked).toMatchObject({ clientId: 'dynamic_agent_client', agentNameHint: 'Orivon', redirectUri: `http://127.0.0.1:${String(CALLBACK_PORT)}/auth/callback`, resource: 'https://api.openai.com/v1', challengeMethod: 'S256' })
  expect(asked.hostId, 'the identity of the browser is a key thumbprint').toMatch(/^urn:ietf:params:oauth:jwk-thumbprint:sha-256:[A-Za-z0-9_-]{43}$/)
  expect(asked.scope.split(' ')).toEqual(expect.arrayContaining(['openid', 'offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct']))
  expect(plan.auth.tokenForms).toHaveLength(1)
  expect(plan.auth.tokenForms[0]).toMatchObject({ grant_type: 'authorization_code', client_id: plan.auth.issuedClient, redirect_uri: asked.redirectUri, resource: 'https://api.openai.com/v1' })
  expect(plan.auth.tokenForms[0]?.['code_verifier']).toBeTruthy()

  expect(await stored(page, `plan:${connection}`), 'the sign-in is kept, sealed').not.toBe('')
  expect(await allStored(page), 'no token in the clear').not.toMatch(/access-\d|refresh-\d|code-\d|jwk-thumbprint/)
  await orderFirst(page, connection)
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
  expect(await outcomesOf(page, connection)).toEqual({ end: 1 })
  expect(await stateOf(connection)).toMatchObject({ state: 'connected', reason: '', inputTokens: 10, outputTokens: 4 })

  const second = await run.chat(asker, 'script:plain')
  expect(second.final?.stopReason).toBe('end')
  expect(plan.auth.refreshes.asked - renewed, 'the renewed token is reused').toBe(1)
  expect(await stateOf(connection)).toMatchObject({ kind: 'chatgpt-plan', billing: 'subscription', state: 'connected', calls: 2 })
  const report = await reportText(run.app)
  expect(report).toMatch(/"chatgpt-plan"/)
  expect(report).not.toMatch(/access-\d|refresh-\d|code-\d|jwk-thumbprint|oaiapp|script:plain/)
  page = await openModelsPage(run.app)

  // The route takes no output limit, so the provider keeps the one the request names: the stream is cut there, the call ends as `length`, and the route is still sent none.
  plan.responses.seen.length = 0
  const cut = await run.chat(asker, 'script:plain', { maxOutputTokens: 2 })
  expect(cut.error).toBeNull()
  expect(cut.items.filter((item) => item.type === 'text').map((item) => item.text).join('')).toBe('Hello,')
  expect(cut.final, 'the route sent "Hello" and ", ": 7 bytes, a token can be one byte, and reasoning is never streamed').toMatchObject({ stopReason: 'length', usage: { outputTokens: 7 + PLAN_HIDDEN_TOKENS } })
  expect(plan.responses.seen[0]!.body, 'max_output_tokens is not sent').not.toHaveProperty('max_output_tokens')
  expect((await outcomesOf(page, connection))['length']).toBe(1)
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

it('[app:model-plan-usage-limit-pauses-new-requests] a spent plan is marked "usage limit", asks nothing more until the person tries again, and no per-request balance is spent, both before the first item and when the limit arrives in the stream', async () => {
  await run.reset()
  plan.responses.seen.length = 0
  plan.responses.queue('usage-limit')
  const walked = await run.chat(asker, 'script:plain')
  expect(walked.error, 'with paying per request off, the call ends').toBe('limit')
  expect(plan.responses.seen).toHaveLength(1)
  expect(paid.requests.filter((request) => request.method === 'POST'), 'a per-request connection is not asked in place of a plan unless the person allows it').toEqual([])
  expect((await run.state('a')).started).toEqual([])
  expect(await stateOf(connection)).toMatchObject({ state: 'usage-limit', reason: 'usage-limit' })

  const paused = await run.chat(asker, 'script:plain')
  expect(paused.error).toBe('limit')
  expect(plan.responses.seen, 'no request left while the plan is spent').toHaveLength(1)

  await askModels(page, { type: 'resume', connection })
  const again = await run.chat(asker, 'script:plain')
  expect(again.final?.stopReason).toBe('end')
  expect(plan.responses.seen, 'the person asking again sends one').toHaveLength(2)
  expect(await stateOf(connection)).toMatchObject({ state: 'connected', reason: '' })

  await run.reset()
  plan.responses.queue('usage-limit-in-stream')
  const broken = await run.chat(asker, 'script:plain')
  expect(broken.items, 'what was read stays read').toEqual([text('Starting')])
  expect(broken.final).toBeNull()
  expect(broken.error).toBe('unavailable')
  expect((await run.state('a')).started, 'a stream already begun is never taken over').toEqual([])
  expect(await stateOf(connection)).toMatchObject({ state: 'usage-limit', reason: 'usage-limit' })
  await run.chat(asker, 'script:plain')
  expect(plan.responses.seen, 'the limit that came in the stream pauses new requests too').toHaveLength(3)
  expect(paid.requests.filter((request) => request.method === 'POST')).toEqual([])
  await askModels(page, { type: 'resume', connection })
}, QA_TEST_TIMEOUT_MS)

it('[app:model-plan-needs-sign-in-when-the-refresh-is-spent] a plan whose refresh token the service no longer takes is "needs sign-in" and sends nothing, and signing in again as the same client makes it answer', async () => {
  await run.reset()
  plan.responses.seen.length = 0
  plan.auth.refresh = 'spent'
  plan.responses.queue('unauthorized')
  const refused = await run.chat(asker, 'script:plain')
  expect(refused.error, 'with paying per request off, the call ends').toBe('limit')
  expect(plan.responses.seen, 'the refused request was not repeated').toHaveLength(1)
  expect(await stateOf(connection)).toMatchObject({ state: 'needs-sign-in', reason: 'auth' })

  await run.chat(asker, 'script:plain')
  expect(plan.responses.seen, 'a signed-out plan is not asked').toHaveLength(1)

  plan.auth.refresh = 'ok'
  await signInOnThePage('Sign in again')
  expect(plan.auth.authorizations).toHaveLength(2)
  expect(plan.auth.authorizations[1]?.clientId, 'the client the service issued is reused').toBe(plan.auth.issuedClient)
  expect(await stateOf(connection)).toMatchObject({ state: 'connected', reason: '' })
  await run.reset()
  const answered = await run.chat(asker, 'script:plain')
  expect(answered.final?.stopReason).toBe('end')
  expect(plan.responses.seen).toHaveLength(2)
}, QA_TEST_TIMEOUT_MS)

it('[app:model-plan-removal-revokes-the-refresh-token] removing the plan revokes its refresh token at the service and then deletes the sign-in and the connection', async () => {
  const refresh = plan.auth.lastRefresh()
  expect(plan.auth.isLive(refresh)).toBe(true)
  expect(await stored(page, 'connections')).toContain(connection)
  await removeConnection(page, connection)
  expect(plan.auth.revoked, 'the service was told').toContain(refresh)
  expect(plan.auth.isLive(refresh), 'the token is dead there').toBe(false)
  expect(await allStored(page)).not.toContain(connection)
  expect((await rows(page)).map((each) => each.id)).toEqual([perRequest])
  plan.responses.seen.length = 0
  paid.requests.length = 0
  await run.reset()
  const after = await run.chat(asker, 'script:plain')
  expect(after.final?.stopReason).toBe('end')
  expect(plan.responses.seen, 'the removed plan is not asked').toEqual([])
  expect(paid.requests, 'the next connection in the order answered').toHaveLength(1)
  expect((await modelWhen(run, 'a', () => true)).started).toEqual([])
}, QA_TEST_TIMEOUT_MS)
