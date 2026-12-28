// The ChatGPT plan answering `LLM_0_1` through the package: the real library, the sessions of its sign-in and a stand-in for the route (test/integrations/plan-responses-fixture.ts): what the route is sent,
// how each failure it can send ends the call, and what the connection's health says after it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ISSUER, createPlanAuth, planAuthFetch } from '../../../../../test/integrations/plan-auth-fixture.ts'
import { createResponsesFixture, responsesFetch } from '../../../../../test/integrations/plan-responses-fixture.ts'
import type { ResponsesPlan } from '../../../../../test/integrations/plan-responses-fixture.ts'
import { FAILURE_WORDS } from '../../../../standards/llm/failure-words.js'
import { DEFAULT_OUTPUT_TOKENS } from '../../../../standards/llm/model-types.js'
import type { ModelRequest } from '../../../../standards/llm/model-types.js'
import type { PiRunner } from '../../engine/pi-bridge.js'
import { createConnectionStore } from '../../integration/connection-store.js'
import { createEngine } from '../../integration/engine-adapter.js'
import { createKeyStore } from '../../integration/key-store.js'
import { USAGE_PROBE_MS, createModelHealth } from '../../integration/model-health.js'
import { createPlan } from '../../integration/plan-adapter.js'
import { createProvider } from '../../integration/provider.js'
import { context, errors, memoryText, read } from '../../integration/tests/support.js'
import { createUsageRecord } from '../../integration/usage-record.js'
import { PLAN_ADDED_TOKENS, PLAN_ADDRESS, PLAN_KIND, PLAN_MODELS } from '../plan-connection.js'
import { BYTES_PER_OUTPUT_TOKEN, PLAN_HIDDEN_TOKENS, cutUsage } from '../plan-output.js'
import { planRequestBody, REJECTED_FIELDS } from '../plan-request.js'
import { fakeNet, fakeSecrets, requestFor } from './plan-support.js'

/** The library's runner is stood in for where a test names one: everything else of the engine is real. */
const library = vi.hoisted(() => ({ runner: undefined as unknown }))
vi.mock('../../engine/pi-bridge.js', async (original) => {
  const real = await original<typeof import('../../engine/pi-bridge.js')>()
  return { ...real, createPiRunner: (deps: Parameters<typeof real.createPiRunner>[0]) => (library.runner as PiRunner | undefined) ?? real.createPiRunner(deps) }
})

const START = 1_800_000_000_000

let clock = START
beforeEach(() => {
  clock = START
  library.runner = undefined
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks() })

async function rig (runner?: PiRunner) {
  library.runner = runner
  const auth = createPlanAuth(() => clock)
  const wire = planAuthFetch(auth).fetch
  const route = createResponsesFixture()
  const kept = memoryText()
  const secrets = fakeSecrets()
  const net = fakeNet()
  const plan = createPlan({ net: net.net, secrets, kept, fetch: wire, now: () => clock })
  const engine = createEngine({ planRequest: planRequestBody, now: () => clock })
  const store = createConnectionStore({ kinds: engine.kinds, kept, now: () => clock })
  const keys = createKeyStore({ secrets, kept })
  const health = createModelHealth(() => clock, FAILURE_WORDS)
  const usage = createUsageRecord({ kept, now: () => clock })
  const made = store.add({ kind: PLAN_KIND, name: 'ChatGPT plan', baseUrl: PLAN_ADDRESS, billing: 'subscription', models: PLAN_MODELS.map((model) => ({ ...model })) })
  if (!made.ok) throw new Error(made.reason)
  const ID = made.connection.id
  const signed = await plan.signIn(undefined, (url) => { void net.send(requestFor(auth.redirectFor(url))) }, new AbortController().signal)
  if (!signed.ok) throw new Error(signed.words)
  await plan.keep(ID, signed.tokens)
  route.accept = signed.tokens.access
  // With the paid switch on, a call a plan could not answer ends with the failure's own kind, which is what these read; with it off it ends `limit` (`provider.test.ts`).
  store.setPaid(true)
  const provider = createProvider({ engine, store, keys, health, usage, plan, fetchFor: () => responsesFetch(route), errors, now: () => clock })
  return { ID, auth, route, plan, health, usage, store, keys, kept, engine, provider, tokens: signed.tokens }
}

const ask = (text: string, extra: Partial<ModelRequest> = {}): ModelRequest => ({ input: [{ role: 'user', parts: [{ type: 'text', text }] }], ...extra })
const live = () => context({ siteId: 'https://bisq.eth', deadlineAt: clock + 30_000 })

async function respond (r: Awaited<ReturnType<typeof rig>>, request: ModelRequest = ask('Hello'), script?: ResponsesPlan) {
  if (script !== undefined) r.route.queue(script)
  return await read(await r.provider.respond?.(live(), request))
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
    expect(r.usage.today(r.ID)).toMatchObject({ calls: 1, inputTokens: 10, outputTokens: 4, outcomes: { end: 1 } })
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

  it('is paid for by the plan, and holds the sign-in as no key', async () => {
    const r = await rig()
    await respond(r)
    expect(r.store.list()[0]?.billing).toBe('subscription')
    expect(r.keys.has(r.ID)).toBe(false)
    expect(JSON.stringify(r.route.seen)).not.toContain(r.tokens.refresh)
    expect(JSON.stringify([...r.kept.held])).not.toContain(r.tokens.refresh)
    expect(await r.provider.models?.(context())).toHaveLength(PLAN_MODELS.length)
  })
})

describe('a plan that is spent', () => {
  const kind = (answer: Awaited<ReturnType<typeof read>>): string | undefined => (answer.error as { kind?: string } | undefined)?.kind

  it('is a usage limit: new requests pause, the health says so, and no reset time is guessed', async () => {
    const r = await rig()
    const first = await respond(r, ask('Hello'), 'usage-limit')
    expect(kind(first)).toBe('usage-limit')
    expect(r.health.stateOf(r.ID)).toBe('usage-limit')
    expect(r.health.conditionOf(r.ID)).toMatchObject({ reason: 'usage-limit', strikes: 1, probeAt: START + USAGE_PROBE_MS })
    expect(JSON.stringify(r.health.conditionOf(r.ID))).not.toMatch(/reset/i)
    const sent = r.route.seen.length
    const second = await respond(r, ask('Hello again'))
    expect(kind(second)).toBe('usage-limit')
    expect(r.route.seen).toHaveLength(sent)
    expect(r.health.conditionOf(r.ID)?.strikes).toBe(1)
    expect(r.health.conditionOf(r.ID)?.probeAt).toBe(START + USAGE_PROBE_MS)
  })

  it('lets one request through when the probe is due, pauses again when it fails, and is connected when one answers', async () => {
    const r = await rig()
    await respond(r, ask('one'), 'usage-limit')
    clock = START + USAGE_PROBE_MS
    r.route.accept = r.tokens.access
    const probe = await respond(r, ask('two'), 'usage-limit')
    expect(kind(probe)).toBe('usage-limit')
    expect(r.route.seen).toHaveLength(2)
    expect(r.health.conditionOf(r.ID)).toMatchObject({ strikes: 2, probeAt: clock + USAGE_PROBE_MS })
    clock += USAGE_PROBE_MS
    const answer = await respond(r, ask('three'))
    expect(answer.error).toBeUndefined()
    expect(r.health.stateOf(r.ID)).toBe('connected')
  })

  it('lets requests through at once when the person asks to try again', async () => {
    const r = await rig()
    await respond(r, ask('one'), 'usage-limit')
    r.health.resume(r.ID)
    expect((await respond(r, ask('two'))).error).toBeUndefined()
    expect(r.health.stateOf(r.ID)).toBe('connected')
  })

  it('is the answer, and the connection is paused after it, when the limit arrives as the failed event of a stream that had begun', async () => {
    const r = await rig()
    const answer = await respond(r, ask('Hello'), 'usage-limit-in-stream')
    expect(answer.items.filter((item) => item.type === 'text').map((item) => item.text).join('')).toBe('Starting')
    expect(kind(answer)).toBe('usage-limit')
    expect(r.health.stateOf(r.ID)).toBe('usage-limit')
    const sent = r.route.seen.length
    expect(kind(await respond(r, ask('again')))).toBe('usage-limit')
    expect(r.route.seen).toHaveLength(sent)
  })

  it('is a usage limit for a person in a workplace too', async () => {
    const r = await rig()
    expect(kind(await respond(r, ask('Hello'), 'workplace-limit'))).toBe('usage-limit')
    expect(r.health.stateOf(r.ID)).toBe('usage-limit')
  })

  it('never asks the person to sign in again for a plan that is spent', async () => {
    const r = await rig()
    await respond(r, ask('Hello'), 'usage-limit')
    expect(r.health.conditionOf(r.ID)?.state).not.toBe('needs-sign-in')
    expect(await signedIn(r)).toBe(true)
  })
})

/** Whether the record of the sign-in is still kept and usable. */
const signedIn = async (r: Awaited<ReturnType<typeof rig>>): Promise<boolean> => r.plan.signInState(r.ID) !== 'signed-out'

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
    expect((answer.error as { kind?: string } | undefined)?.kind).toBe(expected)
    expect(r.health.stateOf(r.ID)).not.toBe('needs-sign-in')
    expect(await signedIn(r)).toBe(true)
    if (expected !== 'model-unavailable') expect(r.health.stateOf(r.ID)).toBe(state)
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
    expect(r.health.stateOf(r.ID)).toBe('connected')
  })

  it('is renewed only once a request: a route that refuses the new token as well is a sign-in that is needed', async () => {
    const r = await rig()
    r.route.accept = undefined
    r.route.queue('unauthorized')
    const answer = await respond(r, ask('Hello'), 'unauthorized')
    expect((answer.error as { kind?: string } | undefined)?.kind).toBe('auth')
    expect(r.auth.refreshes.asked).toBe(1)
    expect(r.route.seen).toHaveLength(2)
  })

  it('is a sign-in that is needed when the sign-in cannot be renewed', async () => {
    const r = await rig()
    r.route.accept = 'a token no one has'
    r.auth.refresh = 'spent'
    const answer = await respond(r, ask('Hello'))
    expect((answer.error as { kind?: string } | undefined)?.kind).toBe('auth')
    expect(r.health.stateOf(r.ID)).toBe('needs-sign-in')
    expect(await signedIn(r)).toBe(false)
  })

  it('is a failure of the connection, and no sign-out, when the sign-in service could not be asked', async () => {
    const r = await rig()
    r.route.accept = 'a token no one has'
    r.auth.refresh = 'down'
    const answer = await respond(r, ask('Hello'))
    expect((answer.error as { kind?: string } | undefined)?.kind).toBe('connection')
    expect(await signedIn(r)).toBe(true)
    expect(r.health.stateOf(r.ID)).toBe('failing')
  })
})

describe('a plan connection with no way to sign in', () => {
  it('is never asked, and its record is never sent as a key', async () => {
    const r = await rig()
    const provider = createProvider({ engine: r.engine, store: r.store, keys: r.keys, health: r.health, usage: r.usage, fetchFor: () => responsesFetch(r.route), errors, now: () => clock })
    const before = r.route.seen.length
    const answer = await read(await provider.respond?.(live(), ask('Hello')))
    expect(answer.error).toBeDefined()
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
    expect(answer.final?.usage.outputTokens).toBe(40 + PLAN_HIDDEN_TOKENS)
    expect(seen).toEqual({ produced: 2, aborted: true, returned: true })
    expect(r.usage.today(r.ID)).toMatchObject({ outputTokens: 40 + PLAN_HIDDEN_TOKENS, outcomes: { length: 1 } })
    expect(r.health.stateOf(r.ID)).toBe('connected')
  })

  it('is 8192 tokens when the request names none', async () => {
    const { runner, seen } = endless(1000)
    const r = await rig(runner)
    const answer = await respond(r)
    expect(written(answer.items)).toHaveLength(DEFAULT_OUTPUT_TOKENS * BYTES_PER_OUTPUT_TOKEN)
    // 25 deltas of 1000 bytes were sent before the one that crossed 24576, and every byte of them is counted
    expect(answer.final).toMatchObject({ stopReason: 'length', usage: { outputTokens: 25 * 1000 + PLAN_HIDDEN_TOKENS } })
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
    expect(answer.final).toMatchObject({ stopReason: 'length', usage: { outputTokens: sent + PLAN_HIDDEN_TOKENS } })
    expect(sent).toBeGreaterThan(10 * BYTES_PER_OUTPUT_TOKEN)
  })

  it('cuts the answer of the route itself, through the real library, and the route is still sent no limit', async () => {
    const r = await rig()
    const answer = await respond(r, ask('Hello', { maxOutputTokens: 2 }))
    expect(written(answer.items)).toBe('Hello,')
    // the route sent 'Hello' and ', ': 7 bytes, of which 6 were passed
    expect(answer.final).toMatchObject({ stopReason: 'length', usage: { outputTokens: 7 + PLAN_HIDDEN_TOKENS } })
    expect(Object.hasOwn(r.route.seen[0]?.body ?? {}, 'max_output_tokens')).toBe(false)
  })

  it('leaves an answer that ends under it as the route reported it, with the route\'s own count of tokens', async () => {
    const r = await rig()
    const answer = await respond(r, ask('Hello', { maxOutputTokens: 100 }))
    expect(written(answer.items)).toBe('Hello, world')
    expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
  })
})
