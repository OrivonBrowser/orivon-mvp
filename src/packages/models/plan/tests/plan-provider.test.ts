// The ChatGPT plan as a provider of `LLM_0_1`, through the real library, the sessions of its sign-in and a stand-in for the route
// (test/integrations/plan-responses-fixture.ts): what the route is sent, how each failure it can send ends the call, and what the connection's
// health says after it.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ISSUER, createPlanAuth, planAuthFetch } from '../../../../../test/integrations/plan-auth-fixture.ts'
import { createResponsesFixture, responsesFetch } from '../../../../../test/integrations/plan-responses-fixture.ts'
import type { ResponsesPlan } from '../../../../../test/integrations/plan-responses-fixture.ts'
import { createFakeKeyring } from '../../../../main/passwords/dev-password-storage.js'
import { createCallLedger } from '../../../../main/standards/model-providers/call-ledger.js'
import type { ModelConnection } from '../../../../main/standards/model-providers/connection.js'
import { createCredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'
import { USAGE_PROBE_MS, createModelHealth } from '../../../../main/standards/model-providers/model-health.js'
import { createModelProvider } from '../../../../main/standards/model-providers/model-provider.js'
import { DEFAULT_OUTPUT_TOKENS } from '../../../../main/standards/model-providers/model-types.js'
import type { ModelRequest } from '../../../../main/standards/model-providers/model-types.js'
import { createPiRunner } from '../../../../main/standards/model-providers/pi-bridge.js'
import type { PiRunner } from '../../../../main/standards/model-providers/pi-bridge.js'
import { PLAN_ADDED_TOKENS, PLAN_ADDRESS, PLAN_KIND, PLAN_MODELS } from '../plan-connection.js'
import { BYTES_PER_OUTPUT_TOKEN, cutUsage } from '../plan-output.js'
import { createPlanSessions } from '../plan-sessions.js'
import { REJECTED_FIELDS } from '../plan-request.js'
import { beginSignIn, completeSignIn, readCallback } from '../plan-sign-in.js'
import type { Endpoints } from '../plan-sign-in.js'
import { context, read } from '../../../../main/standards/model-providers/tests/provider-support.js'

const START = 1_800_000_000_000
const ID = 'model-0123456789ab'
const ENDPOINTS: Endpoints = { authorize: `${ISSUER}/api/accounts/authorize`, token: `${ISSUER}/api/accounts/oauth/token`, revocation: `${ISSUER}/api/accounts/oauth/revoke`, jwks: `${ISSUER}/.well-known/jwks.json` }
const CONNECTION: ModelConnection = { id: ID, kind: PLAN_KIND, name: 'ChatGPT plan', baseUrl: PLAN_ADDRESS, billing: 'subscription', models: PLAN_MODELS.map((model) => ({ ...model })), addedAt: START, refreshedAt: START }

let dir: string
let clock = START
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-plan-provider-'))
  clock = START
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

async function rig (runner: PiRunner = createPiRunner()) {
  const auth = createPlanAuth(() => clock)
  const wire = planAuthFetch(auth).fetch
  const route = createResponsesFixture()
  const vault = createCredentialVault({ path: join(dir, 'model-credentials.json'), storage: createFakeKeyring() })
  const sessions = createPlanSessions({ vault, fetch: wire, now: () => clock })
  const attempt = await beginSignIn(ENDPOINTS, 'urn:host')
  const callback = readCallback(auth.redirectFor(attempt.url), attempt)
  if (!callback.ok) throw new Error('refused')
  const signed = await completeSignIn(wire, ENDPOINTS, attempt, callback, clock)
  if (!signed.ok) throw new Error('failed')
  await sessions.keep(ID, signed.tokens)
  route.accept = signed.tokens.access
  const ledger = createCallLedger({ now: () => clock })
  const health = createModelHealth(() => clock)
  const made = createModelProvider({ connection: CONNECTION, vault, ledger, health, runner, plan: sessions, fetchFor: () => responsesFetch(route), partiesOf: () => ({ caller: 'https://bisq.eth' }), now: () => clock })
  return { auth, route, sessions, health, ledger, made, tokens: signed.tokens }
}

const ask = (text: string, extra: Partial<ModelRequest> = {}): ModelRequest => ({ input: [{ role: 'user', parts: [{ type: 'text', text }] }], ...extra })
const live = () => context({ deadlineAt: clock + 30_000 })

async function respond (r: Awaited<ReturnType<typeof rig>>, request: ModelRequest = ask('Hello'), plan?: ResponsesPlan) {
  if (plan !== undefined) r.route.queue(plan)
  return await read(await r.made.call('LLM_0_1', 'respond', [request], live()))
}

describe('what the route is sent', () => {
  it('is handed to the library as the guarded fetch alone: a request the library makes to another address is not made', async () => {
    const attempted: string[] = []
    const runner: PiRunner = {
      stream: (call) => (async function * () {
        await call.fetch('https://evil.example.test/v1/responses').catch((error: Error) => { attempted.push(error.message) })
        yield { type: 'done', reason: 'stop', message: { stopReason: 'stop', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } } } as const
      })(),
      forget: () => undefined,
      providers: () => [],
      catalogue: async () => new Map(),
      effortLevels: async () => new Map()
    }
    const r = await rig(runner)
    await respond(r)
    expect(attempted).toEqual(['a model request is only made to the address of its connection'])
    expect(r.route.seen).toEqual([])
  })

  it('is the Responses route at the address of the plan, with the access token of the sign-in as the bearer, and the answer streams through', async () => {
    const r = await rig()
    const answer = await respond(r, ask('Hello', { instructions: 'Answer briefly.' }))
    expect(answer.error).toBeUndefined()
    expect(answer.items.filter((item) => item.type === 'text').map((item) => item.text).join('')).toBe('Hello, world')
    expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
    expect(r.route.seen).toHaveLength(1)
    expect(r.route.seen[0]).toMatchObject({ method: 'POST', path: '/v1/responses' })
    expect(r.route.seen[0]?.headers['authorization']).toBe(`Bearer ${r.tokens.access}`)
    expect(r.ledger.entries()[0]).toMatchObject({ provider: ID, destination: 'https://api.openai.com', outcome: 'end' })
  })

  it('stores nothing, streams, and carries none of the fields the route rejects, however the request asks', async () => {
    const r = await rig()
    await respond(r, ask('Hello', { instructions: 'Answer briefly.', maxOutputTokens: 100, conversationId: 'conversation-1', tools: [{ name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object","properties":{}}' }] }))
    const body: Record<string, unknown> = r.route.seen[0]?.body ?? {}
    expect(body['store']).toBe(false)
    expect(body['stream']).toBe(true)
    expect(body['model']).toBe('gpt-5.5')
    for (const field of REJECTED_FIELDS) expect(Object.hasOwn(body, field), field).toBe(false)
    expect(body['prompt_cache_key'], 'a key of the caller, not the id the caller wrote').toMatch(/^[A-Za-z0-9_-]{43}$/)
    await respond(r, ask('Hello again', { conversationId: 'conversation-1' }))
    expect(r.route.seen[1]?.body?.['prompt_cache_key'], 'one caller and one id make one key').toBe(body['prompt_cache_key'])
    expect((body['tools'] as Array<{ type: string }>).map((tool) => tool.type)).toEqual(['function'])
  })

  it('sends the instructions where the route allows them and never as a system item', async () => {
    const r = await rig()
    await respond(r, ask('Hello', { instructions: 'Answer briefly.' }))
    const body: Record<string, unknown> = r.route.seen[0]?.body ?? {}
    const input = body['input'] as Array<Record<string, unknown>>
    expect(input.some((item) => item['role'] === 'system')).toBe(false)
    expect(body['instructions']).toBe('Answer briefly.')
    expect(input.map((item) => item['role'])).toEqual(['user'])
  })

  it('continues a conversation from its history in the request, never from a response id', async () => {
    const r = await rig()
    const request: ModelRequest = {
      input: [
        { role: 'user', parts: [{ type: 'text', text: 'What time is it?' }] },
        { role: 'assistant', parts: [{ type: 'toolCall', id: 'call_1', name: 'get_time', arguments: '{"zone":"UTC"}' }] },
        { role: 'tool', toolCallId: 'call_1', parts: [{ type: 'text', text: '12:00' }] }
      ],
      tools: [{ name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object","properties":{}}' }]
    }
    const answer = await respond(r, request)
    expect(answer.error).toBeUndefined()
    const body: Record<string, unknown> = r.route.seen[0]?.body ?? {}
    expect(Object.hasOwn(body, 'previous_response_id')).toBe(false)
    const kinds = (body['input'] as Array<Record<string, unknown>>).map((item) => item['type'] ?? item['role'])
    expect(kinds).toContain('function_call')
    expect(kinds).toContain('function_call_output')
  })

  it('streams a tool call whole', async () => {
    const r = await rig()
    const answer = await respond(r, ask('What time is it?', { tools: [{ name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object","properties":{}}' }] }), 'tool')
    expect(answer.items.find((item) => item.type === 'toolCall')).toMatchObject({ name: 'get_time', arguments: '{"zone":"UTC"}' })
    expect(answer.final?.stopReason).toBe('tool')
  })

  it('is paid for by the plan, and holds the sign-in as no key', () => {
    return rig().then(async (r) => {
      expect(r.made.billing).toBe('subscription')
      expect(r.made.where).toBe('the service you connected')
      const raw = JSON.stringify(r.route.seen)
      expect(raw).not.toContain(r.tokens.refresh)
      expect(await r.made.call('LLM_0_1', 'models', [], live())).toHaveLength(PLAN_MODELS.length)
    })
  })
})

describe('a plan that is spent', () => {
  const kind = (answer: Awaited<ReturnType<typeof read>>): string | undefined => answer.error?.platformCode

  it('is a usage limit: new requests pause, the health says so, and no reset time is guessed', async () => {
    const r = await rig()
    const first = await respond(r, ask('Hello'), 'usage-limit')
    expect(kind(first)).toBe('usage-limit')
    expect(r.health.stateOf(ID)).toBe('usage-limit')
    expect(r.health.conditionOf(ID)).toMatchObject({ reason: 'usage-limit', strikes: 1, probeAt: START + USAGE_PROBE_MS })
    expect(JSON.stringify(r.health.conditionOf(ID))).not.toMatch(/reset/i)
    const sent = r.route.seen.length
    const second = await respond(r, ask('Hello again'))
    expect(kind(second)).toBe('usage-limit')
    expect(r.route.seen).toHaveLength(sent)
    expect(r.health.conditionOf(ID)?.strikes).toBe(1)
    expect(r.health.conditionOf(ID)?.probeAt).toBe(START + USAGE_PROBE_MS)
  })

  it('lets one request through when the probe is due, pauses again when it fails, and is connected when one answers', async () => {
    const r = await rig()
    await respond(r, ask('one'), 'usage-limit')
    clock = START + USAGE_PROBE_MS
    r.route.accept = r.tokens.access
    const probe = await respond(r, ask('two'), 'usage-limit')
    expect(kind(probe)).toBe('usage-limit')
    expect(r.route.seen).toHaveLength(2)
    expect(r.health.conditionOf(ID)).toMatchObject({ strikes: 2, probeAt: clock + USAGE_PROBE_MS })
    clock += USAGE_PROBE_MS
    const answer = await respond(r, ask('three'))
    expect(answer.error).toBeUndefined()
    expect(r.health.stateOf(ID)).toBe('connected')
  })

  it('lets requests through at once when the person asks to try again', async () => {
    const r = await rig()
    await respond(r, ask('one'), 'usage-limit')
    r.health.resume(ID)
    expect((await respond(r, ask('two'))).error).toBeUndefined()
    expect(r.health.stateOf(ID)).toBe('connected')
  })

  it('is the answer, and the connection is paused after it, when the limit arrives as the failed event of a stream that had begun', async () => {
    const r = await rig()
    const answer = await respond(r, ask('Hello'), 'usage-limit-in-stream')
    expect(answer.items.filter((item) => item.type === 'text').map((item) => item.text).join('')).toBe('Starting')
    expect(kind(answer)).toBe('usage-limit')
    expect(r.health.stateOf(ID)).toBe('usage-limit')
    const sent = r.route.seen.length
    expect(kind(await respond(r, ask('again')))).toBe('usage-limit')
    expect(r.route.seen).toHaveLength(sent)
  })

  it('is a usage limit for a person in a workplace too', async () => {
    const r = await rig()
    expect(kind(await respond(r, ask('Hello'), 'workplace-limit'))).toBe('usage-limit')
    expect(r.health.stateOf(ID)).toBe('usage-limit')
  })

  it('never asks the person to sign in again for a plan that is spent', async () => {
    const r = await rig()
    await respond(r, ask('Hello'), 'usage-limit')
    expect(r.health.conditionOf(ID)?.state).not.toBe('needs-sign-in')
    expect(await r.sessions.signedIn(ID)).toBe(true)
  })
})

describe('the other codes of the route', () => {
  it.each<[ResponsesPlan, string, string]>([
    ['not-eligible', 'rejected', 'failing'],
    ['unsupported', 'rejected', 'failing'],
    ['route-not-supported', 'rejected', 'failing'],
    ['invalid-user', 'rejected', 'failing'],
    ['usage-unavailable', 'connection', 'failing'],
    ['model-missing', 'model-unavailable', 'failing']
  ])('%s is %s: the sign-in is kept and no new sign-in is asked for (%s)', async (plan, expected, state) => {
    const r = await rig()
    r.route.accept = undefined
    // A 401 is sent once more with a renewed token; the route says the same the second time.
    if (plan === 'invalid-user') r.route.queue('invalid-user')
    const answer = await respond(r, ask('Hello'), plan)
    expect(answer.error?.platformCode).toBe(expected)
    expect(r.health.stateOf(ID)).not.toBe('needs-sign-in')
    expect(await r.sessions.signedIn(ID)).toBe(true)
    if (expected !== 'model-unavailable') expect(r.health.stateOf(ID)).toBe(state)
  })
})

describe('an access token the route refuses', () => {
  it('is renewed once and the request is sent again with the new token, which answers', async () => {
    const r = await rig()
    r.route.accept = undefined
    const answer = await respond(r, ask('Hello'), 'unauthorized')
    expect(answer.error).toBeUndefined()
    expect(r.auth.refreshes.asked).toBe(1)
    expect(r.route.seen).toHaveLength(2)
    expect(r.route.seen[0]?.headers['authorization']).toBe(`Bearer ${r.tokens.access}`)
    expect(r.route.seen[1]?.headers['authorization']).toBe(`Bearer ${r.auth.lastAccess()}`)
    expect(r.health.stateOf(ID)).toBe('connected')
  })

  it('is renewed only once a request: a route that refuses the new token as well is a sign-in that is needed', async () => {
    const r = await rig()
    r.route.accept = undefined
    r.route.queue('unauthorized')
    const answer = await respond(r, ask('Hello'), 'unauthorized')
    expect(answer.error?.platformCode).toBe('auth')
    expect(r.auth.refreshes.asked).toBe(1)
    expect(r.route.seen).toHaveLength(2)
  })

  it('is a sign-in that is needed when the sign-in cannot be renewed', async () => {
    const r = await rig()
    r.route.accept = 'a token no one has'
    r.auth.refresh = 'spent'
    const answer = await respond(r, ask('Hello'))
    expect(answer.error?.platformCode).toBe('auth')
    expect(r.health.stateOf(ID)).toBe('needs-sign-in')
    expect(await r.sessions.signedIn(ID)).toBe(false)
  })

  it('is a failure of the connection, and no sign-out, when the sign-in service could not be asked', async () => {
    const r = await rig()
    r.route.accept = 'a token no one has'
    r.auth.refresh = 'down'
    const answer = await respond(r, ask('Hello'))
    expect(answer.error?.platformCode).toBe('connection')
    expect(await r.sessions.signedIn(ID)).toBe(true)
    expect(r.health.stateOf(ID)).toBe('failing')
  })
})

describe('a plan connection with no way to renew its sign-in', () => {
  it('is never asked with the record of the sign-in as a key', async () => {
    const r = await rig()
    const vault = createCredentialVault({ path: join(dir, 'other.json'), storage: createFakeKeyring() })
    await vault.put(ID, JSON.stringify({ v: 1, clientId: 'x', subject: 'y' }))
    const made = createModelProvider({ connection: CONNECTION, vault, ledger: createCallLedger({ now: () => clock }), health: createModelHealth(() => clock), runner: createPiRunner(), fetchFor: () => responsesFetch(r.route), partiesOf: () => ({ caller: 'https://bisq.eth' }), now: () => clock })
    const before = r.route.seen.length
    const answer = await read(await made.call('LLM_0_1', 'respond', [ask('Hello')], live()))
    expect(answer.error?.platformCode).toBe('auth')
    expect(r.route.seen).toHaveLength(before)
  })
})

describe('the output limit of a request, which the route does not take', () => {
  /** A library that writes `size` bytes at a time until the stream is stopped upstream, and gives up after a hundred, so a stream nothing stops fails the test. */
  function endless (size: number) {
    const seen = { produced: 0, aborted: false, returned: false }
    const runner: PiRunner = {
      stream: (call) => (async function * () {
        try {
          for (let at = 0; at < 100; at += 1) {
            seen.produced += 1
            yield { type: 'text_delta', delta: 'x'.repeat(size) } as const
          }
        } finally {
          seen.aborted = call.signal.aborted
          seen.returned = true
        }
      })(),
      forget: () => undefined,
      providers: () => [],
      catalogue: async () => new Map(),
      effortLevels: async () => new Map()
    }
    return { runner, seen }
  }
  const written = (items: readonly { type: string, text?: string }[]): string => items.filter((item) => item.type === 'text').map((item) => item.text).join('')

  it('cuts a stream that goes past it there, ends the call as length and stops the request upstream', async () => {
    const { runner, seen } = endless(20)
    const r = await rig(runner)
    const answer = await respond(r, ask('Write a long story.', { maxOutputTokens: 10 }))
    expect(written(answer.items)).toHaveLength(10 * BYTES_PER_OUTPUT_TOKEN)
    expect(answer.final?.stopReason).toBe('length')
    // two deltas of 20 bytes arrived: 30 were passed and all 40 were sent, and a token can be one byte, so 40 is what the call is recorded at
    expect(answer.final?.usage.outputTokens).toBe(40)
    expect(seen).toEqual({ produced: 2, aborted: true, returned: true })
    expect(r.ledger.entries()[0]).toMatchObject({ outcome: 'length', outputTokens: 40 })
    expect(r.health.stateOf(ID)).toBe('connected')
  })

  it('is 8192 tokens when the request names none', async () => {
    const { runner, seen } = endless(1000)
    const r = await rig(runner)
    const answer = await respond(r)
    expect(written(answer.items)).toHaveLength(DEFAULT_OUTPUT_TOKENS * BYTES_PER_OUTPUT_TOKEN)
    // 25 deltas of 1000 bytes were sent before the one that crossed 24576, and every byte of them is counted
    expect(answer.final).toMatchObject({ stopReason: 'length', usage: { outputTokens: 25 * 1000 } })
    expect(seen.aborted).toBe(true)
  })

  it('records a cut call as the router counts one that ends with no report, so the budget never falls short of the bound', async () => {
    const { runner } = endless(20)
    const r = await rig(runner)
    const request = ask('Write a long story.', { maxOutputTokens: 10 })
    const answer = await respond(r, request)
    expect(answer.final?.usage).toEqual(cutUsage(request, 10, 40))
    expect(answer.final?.usage.inputTokens).toBeGreaterThanOrEqual(PLAN_ADDED_TOKENS)
  })

  it('counts the bytes of a tool call it drops among those the service sent', async () => {
    const runner: PiRunner = {
      stream: () => (async function * () {
        yield { type: 'text_delta', delta: 'x'.repeat(20) } as const
        yield { type: 'toolcall_end', toolCall: { id: 'call_1', name: 'get_time', arguments: { zone: 'y'.repeat(40) } } } as const
        yield { type: 'text_delta', delta: 'never read' } as const
      })(),
      forget: () => undefined,
      providers: () => [],
      catalogue: async () => new Map(),
      effortLevels: async () => new Map()
    }
    const r = await rig(runner)
    const answer = await respond(r, ask('What time is it?', { maxOutputTokens: 10 }))
    const sent = 20 + 'get_time'.length + JSON.stringify({ zone: 'y'.repeat(40) }).length
    expect(answer.items.some((item) => item.type === 'toolCall'), 'the call that does not fit whole is not passed').toBe(false)
    expect(written(answer.items)).toBe('x'.repeat(20))
    expect(answer.final).toMatchObject({ stopReason: 'length', usage: { outputTokens: sent } })
    expect(sent).toBeGreaterThan(10 * BYTES_PER_OUTPUT_TOKEN)
  })

  it('cuts the answer of the route itself, through the real library, and the route is still sent no limit', async () => {
    const r = await rig()
    const answer = await respond(r, ask('Hello', { maxOutputTokens: 2 }))
    expect(written(answer.items)).toBe('Hello,')
    // the route sent 'Hello' and ', ': 7 bytes, of which 6 were passed
    expect(answer.final).toMatchObject({ stopReason: 'length', usage: { outputTokens: 7 } })
    expect(Object.hasOwn(r.route.seen[0]?.body ?? {}, 'max_output_tokens')).toBe(false)
  })

  it('leaves an answer that ends under it as the route reported it, with the route\'s own count of tokens', async () => {
    const r = await rig()
    const answer = await respond(r, ask('Hello', { maxOutputTokens: 100 }))
    expect(written(answer.items)).toBe('Hello, world')
    expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
  })

  it('declares what the route adds to every call', async () => {
    const r = await rig()
    expect(r.made.meterOverhead).toBe(PLAN_ADDED_TOKENS)
  })
})
