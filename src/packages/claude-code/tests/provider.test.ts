// The whole path of a call against the fixture program: the checks, the session, the lines, the tools, the failures and who pays. The program is a real process
// behind a stand-in for `native`; the real one is never started.
import { afterEach, describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import type { IntegrationCallContext } from '../../../contracts/index.js'
import { DEFAULT_OUTPUT_TOKENS } from '../../../standards/llm/model-types.js'
import type { ModelItem, ModelMessage, ModelRequest } from '../../../standards/llm/model-types.js'
import { FIRST_ITEM_MS, MAX_SESSIONS, STREAM_BYTES_PER_TOKEN, USAGE_PROBE_MS } from '../integration/limits.js'
import { CHECK_WORDS } from '../integration/login.js'
import { createClaudeProvider } from '../integration/provider.js'
import { factsOf } from '../integration/report.js'
import { createSettings } from '../integration/settings.js'
import { fakeNative } from './fake-native.js'
import type { FakeNative } from './fake-native.js'

const MODELS = [
  { value: 'default', displayName: 'Default', resolvedModel: 'claude-opus-4-8', supportsEffort: true, supportedEffortLevels: ['low', 'high'] },
  { value: 'haiku', displayName: 'Haiku', resolvedModel: 'claude-haiku-4-5' }
]

const made: FakeNative[] = []
afterEach(async () => { for (const each of made.splice(0)) await each.dispose() })

class Refused extends Error { readonly code = 'invalid' }
class Limited extends Error { readonly code = 'limit' }

function rig (config: Record<string, unknown> = {}, options: { paid?: boolean, firstItemMs?: number, detect?: { timeoutMs?: number, maxChars?: number } } = {}) {
  const fake = fakeNative({ models: MODELS, ...config })
  made.push(fake)
  const stored = new Map<string, string>()
  const settings = createSettings({ getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => { stored.set(key, value) }, removeItem: (key) => { stored.delete(key) } })
  settings.setPaid(options.paid ?? false)
  const conditions = new Map<string, string>()
  let now = 1_000_000
  const provider = createClaudeProvider({
    native: fake.native,
    settings,
    host: {
      refusal: (reason) => new Refused(reason),
      limit: (reason) => new Limited(reason),
      condition: (id, words) => { if (words === undefined) conditions.delete(id); else conditions.set(id, words) }
    },
    now: () => now,
    changed: () => {},
    ...(options.detect === undefined ? {} : { detect: options.detect }),
    ...(options.firstItemMs === undefined ? {} : { firstItemMs: options.firstItemMs })
  })
  const respond = provider.implementation['respond'] as (context: IntegrationCallContext, request: ModelRequest) => AsyncGenerator<ModelItem, { stopReason: string }>
  const context = (over: Partial<IntegrationCallContext> = {}): IntegrationCallContext => ({ signal: new AbortController().signal, deadlineAt: Number.POSITIVE_INFINITY, siteId: 'site-a', ...over } as IntegrationCallContext)

  async function call (request: ModelRequest, over: Partial<IntegrationCallContext> = {}) {
    const items: ModelItem[] = []
    const reading = respond(context(over), request)
    for (;;) {
      const step = await reading.next()
      if (step.done === true) return { items, final: step.value, text: items.filter((item) => item.type === 'text').map((item) => item.text).join('') }
      items.push(step.value)
    }
  }
  return { fake, provider, settings, stored, conditions, call, advance: (ms: number) => { now += ms } }
}

const user = (text: string): ModelMessage => ({ role: 'user', parts: [{ type: 'text', text }] })
const ask = (text: string, over: Partial<ModelRequest> = {}): ModelRequest => ({ input: [user(text)], ...over })
const thrown = async (promise: Promise<unknown>): Promise<{ code?: string, platformCode?: string, message: string }> => await promise.then(() => { throw new Error('resolved') }, (error) => error as { message: string })
const sessions = (fake: FakeNative): Array<Record<string, any>> => fake.records().filter((record) => record['servers'] !== undefined)
const TOOL = { name: 'lookup', description: 'Looks a thing up.', parameters: '{"type":"object"}' }

describe('a call answered by the person\'s Claude Code', () => {
  it('streams the answer and ends with what the program counted', async () => {
    const r = rig()
    const { text, final, items } = await r.call(ask('script:plain'))
    expect(text).toBe('Hello, world')
    expect(final.stopReason).toBe('end')
    expect(items.at(-1)).toMatchObject({ type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } })
    expect(r.fake.connects).toContain('version')
    expect(r.fake.connects).toContain('login')
  })

  it('tells the program the instructions, the tool server, the model and the effort, and gives it only the fixed command', async () => {
    const r = rig()
    r.settings.setEffort('high')
    await r.call(ask('script:plain', { instructions: 'Be brief.' }))
    const [session] = sessions(r.fake)
    expect(session).toMatchObject({ instructions: 'Be brief.', servers: ['orivon'] })
    expect(session?.['args']).toContain('--disable-slash-commands')
    expect(r.fake.records().find((record) => record['settings'] !== undefined)?.['settings']).toEqual({ model: 'default', effortLevel: 'high' })
  })

  it('gives a fixed line when the caller gave no instructions, and omits the effort when none is set or the model takes none', async () => {
    const r = rig()
    r.settings.setEffort('high')
    await r.call(ask('script:plain', { model: 'haiku' }))
    expect(sessions(r.fake)[0]?.['instructions']).toBe('You are a helpful assistant.')
    expect(r.fake.records().find((record) => record['settings'] !== undefined)?.['settings']).toEqual({ model: 'haiku' })
    expect(r.provider.counts.effortsDropped).toBe(1)
  })

  it('refuses a model the program does not list, before a session is started, as a miss of nothing', async () => {
    const r = rig()
    const error = await thrown(r.call(ask('script:plain', { model: 'claude-9' })))
    expect(error).toMatchObject({ code: 'unavailable', platformCode: 'model-unavailable' })
    expect(sessions(r.fake)).toEqual([])
    expect(r.conditions.size).toBe(0)
  })

  it('holds a call for a model it lists that the program then refuses, and lets it go on when the person allows paying', async () => {
    expect((await thrown(rig().call(ask('script:no-model', { model: 'haiku' })))).code).toBe('limit')
    expect(await thrown(rig({}, { paid: true }).call(ask('script:no-model', { model: 'haiku' })))).toMatchObject({ code: 'unavailable', platformCode: 'model-unavailable' })
    // The host that tests a package at its install starts no program: the vector for an unknown id reads `unavailable` there.
    for (const code of ['denied', 'unavailable']) {
      const none = rig()
      none.fake.refuse({ code })
      expect(await thrown(none.call(ask('script:plain', { model: 'no-such-model-0' }))), code).toMatchObject({ code: 'unavailable', platformCode: 'model-unavailable' })
    }
  })

  it('ends a call whose first item does not come itself, before the browser would count it against the package, and leaves no program running', async () => {
    expect(FIRST_ITEM_MS).toBeLessThan(USE_LIMITS.streamIdleMs)
    const r = rig({}, { firstItemMs: 600 })
    await r.provider.models()
    r.fake.hold()
    expect((await thrown(r.call(ask('script:plain')))).code).toBe('limit')
    expect(r.conditions.get('program')).toBe('Claude Code did not answer in time.')
    r.fake.letGo()
    await expect.poll(() => r.fake.running()).toBe(0)
  })

  it('refuses a request the code does not allow, and instructions longer than it takes, before any program', async () => {
    const r = rig()
    expect((await thrown(r.call({ input: [] }))).code).toBe('invalid')
    expect((await thrown(r.call(ask('x', { instructions: 'a'.repeat(24_001) })))).code).toBe('invalid')
    expect(r.fake.connects).toEqual([])
  })

  it('runs the tools the program asks for, and goes on with the same program when the results arrive', async () => {
    const r = rig()
    const request = ask('script:two-tools', { tools: [TOOL], conversationId: 'c1' })
    const first = await r.call(request)
    expect(first.final.stopReason).toBe('tool')
    const calls = first.items.filter((item) => item.type === 'toolCall')
    expect(calls).toHaveLength(2)
    const results: ModelMessage[] = calls.map((item) => ({ role: 'tool', toolCallId: item.id as string, parts: [{ type: 'text', text: `done ${item.id as string}` }] }))
    const second = await r.call({ ...request, input: [...request.input, { role: 'assistant', parts: calls.map((item) => ({ type: 'toolCall' as const, id: item.id as string, name: item.name as string, arguments: item.arguments as string })) }, ...results] })
    expect(second.text).toContain('The tools said: done')
    expect(second.final.stopReason).toBe('end')
    expect(sessions(r.fake)).toHaveLength(1)
  })

  it('carries a picture a tool returned to the program', async () => {
    const r = rig()
    const request = ask('script:tool', { tools: [TOOL], conversationId: 'c1' })
    const first = await r.call(request)
    const call = first.items.find((item) => item.type === 'toolCall') as ModelItem
    const second = await r.call({ ...request, input: [...request.input, { role: 'assistant', parts: [{ type: 'toolCall', id: call.id as string, name: call.name as string, arguments: '{}' }] }, { role: 'tool', toolCallId: call.id as string, parts: [{ type: 'image', mediaType: 'image/png', data: new Uint8Array(12) }] }] })
    expect(second.text).toContain('<picture image/png 12 bytes>')
  })

  it('goes on when the program takes a tool call back', async () => {
    const r = rig()
    const answer = await r.call(ask('script:abandon', { tools: [TOOL] }))
    expect(['end', 'tool']).toContain(answer.final.stopReason)
  })

  it('frames a turn that begins with a slash, so the program reads it as words', async () => {
    const r = rig()
    await r.call(ask('/config model=x'))
    expect(r.fake.turns()[0]).toMatchObject({ command: false, text: 'User: /config model=x' })
  })

  it('starts another program from a transcript for a call that does not continue the conversation', async () => {
    const r = rig()
    await r.call(ask('one', { conversationId: 'c1' }))
    await r.call(ask('two', { conversationId: 'c1' }))
    expect(sessions(r.fake)).toHaveLength(2)
  })

  it('shares no session between callers that wrote the same conversation id', async () => {
    const r = rig()
    const first = ask('one', { conversationId: 'c1' })
    await r.call(first)
    await r.call({ ...first, input: [...first.input, { role: 'assistant', parts: [{ type: 'text', text: 'x' }] }, user('two')] }, { siteId: 'site-b' })
    expect(sessions(r.fake)).toHaveLength(2)
  })

  it('cuts an answer at the output cap and ends the program', async () => {
    const r = rig()
    const answer = await r.call(ask('script:long:2000', { maxOutputTokens: 100, conversationId: 'c1' }))
    expect(answer.final.stopReason).toBe('length')
    expect(r.provider.manager.open()).toBe(0)
  })

  it('keeps the answer alive while the model thinks and says an unshared thought once', async () => {
    const r = rig()
    const { items } = await r.call(ask('script:thinking'))
    expect(items.filter((item) => item.type === 'reasoning')).toEqual([{ type: 'reasoning', text: '' }])
  })

  it('cancels a call that is left, and ends its program', async () => {
    const r = rig()
    const controller = new AbortController()
    const run = r.call(ask('script:hang'), { signal: controller.signal })
    setTimeout(() => { controller.abort() }, 400)
    expect((await run).final.stopReason).toBe('cancelled')
    await expect.poll(() => r.fake.running()).toBe(0)
  })

  it('ends a call that runs past its deadline as timeout', async () => {
    const r = rig({}, { paid: true })
    const error = await thrown(r.call(ask('script:hang'), { deadlineAt: 1_000_400 }))
    expect(error.platformCode).toBe('timeout')
  })

  it('keeps at most four programs and ends an idle one for the next', async () => {
    const r = rig()
    for (let at = 0; at <= MAX_SESSIONS; at += 1) await r.call(ask('script:plain', { conversationId: `c${String(at)}` }))
    expect(r.provider.manager.open()).toBeLessThanOrEqual(MAX_SESSIONS)
  }, 30_000)

  it('refuses a program that lists a slash command or a skill, or whose tools are not the ones it was told of', async () => {
    for (const config of [{ slashCommands: ['config'] }, { skills: ['review'] }, { apiKeySource: 'ANTHROPIC_API_KEY' }, { serverFails: true }]) {
      const r = rig(config, { paid: true })
      expect((await thrown(r.call(ask('script:plain')))).platformCode, JSON.stringify(config)).toBe('rejected')
    }
  })

  it('refuses a session whose program did not take the effort asked for', async () => {
    const r = rig({ ignoreEffort: true }, { paid: true })
    r.settings.setEffort('low')
    await thrown(r.call(ask('script:plain')))
    expect(r.fake.turns()).toEqual([])
  })
})

describe('a program that cannot be used', () => {
  it.each<[string, Record<string, unknown>, string, string]>([
    ['is too old', { version: '2.1.100' }, 'too-old', 'connection'],
    ['is signed out', { auth: { loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' } }, 'not-signed-in', 'auth'],
    ['is signed in with an API key', { auth: { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' } }, 'api-key-login', 'auth'],
    ['is a team plan', { auth: { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'team' } }, 'organisation-plan', 'auth'],
    ['answers nothing readable about its login', { auth: 'noise' }, 'login-unreadable', 'connection']
  ])('is not started when it %s', async (_name, config, code, kind) => {
    const r = rig(config, { paid: true })
    const error = await thrown(r.call(ask('script:plain')))
    expect(error.platformCode).toBe(kind)
    expect(sessions(r.fake)).toEqual([])
    expect(r.fake.turns()).toEqual([])
    expect(factsOf(r.provider, r.settings)['login']).toBe(code)
  })

  it.each([['not-found', 'not-found'], ['refused-here', 'refused-here'], ['not-yours', 'not-yours']])('says what the browser said when connect rejects with %s', async (platformCode, code) => {
    const r = rig()
    r.fake.refuse({ code: 'unavailable', platformCode })
    expect(await r.provider.check()).toMatchObject({ ok: false, code })
    expect(r.conditions.get('program')).toBe(CHECK_WORDS[code as keyof typeof CHECK_WORDS].slice(0, 80))
  })

  it('says the grant is missing when it is', async () => {
    const r = rig()
    r.fake.refuse({ code: 'denied' })
    expect(await r.provider.check()).toMatchObject({ ok: false, code: 'not-granted' })
  })
})

describe('who pays when the plan cannot answer', () => {
  it('ends the call with limit, without words, while paying per request is off', async () => {
    const r = rig()
    const error = await thrown(r.call(ask('script:plan-limit')))
    expect(error.code).toBe('limit')
    expect(error.message).not.toMatch(/claude|session limit/i)
  })

  it('lets the router go on when the person turned paying per request on', async () => {
    const r = rig({}, { paid: true })
    expect(await thrown(r.call(ask('script:plan-limit')))).toMatchObject({ code: 'unavailable', platformCode: 'usage-limit' })
  })

  it('leaves a spent plan alone until it is tried again, then tries it', async () => {
    const r = rig()
    await thrown(r.call(ask('script:plan-limit')))
    const started = r.fake.connects.length
    expect((await thrown(r.call(ask('script:plain')))).code).toBe('limit')
    expect(r.fake.connects).toHaveLength(started)
    r.advance(USAGE_PROBE_MS)
    expect((await r.call(ask('script:plain'))).text).toBe('Hello, world')
    expect(r.conditions.size).toBe(0)
  })

  it('tells a throttle apart from a spent plan', async () => {
    const r = rig({}, { paid: true })
    expect((await thrown(r.call(ask('script:throttled')))).platformCode).toBe('rate-limit')
  })

  it('tells a signed-out answer as auth', async () => {
    const r = rig({}, { paid: true })
    expect((await thrown(r.call(ask('script:signed-out')))).platformCode).toBe('auth')
  })
})

describe('the models and the report', () => {
  it('lists what the program lists, with the maker\'s public id where it named it, asking once', async () => {
    const r = rig()
    const models = async (): Promise<unknown> => await (r.provider.implementation['models'] as () => Promise<unknown>)()
    expect(await models()).toEqual([
      { id: 'default', name: 'Default', contextTokens: 200_000, outputTokens: 32_000, tools: true, images: true, known: { id: 'claude-opus-4-8', name: 'Claude Opus 4.8' } },
      { id: 'haiku', name: 'Haiku', contextTokens: 200_000, outputTokens: 32_000, tools: true, images: true, known: { id: 'claude-haiku-4-5', name: 'Claude Haiku 4.5' } }
    ])
    await models()
    expect(r.fake.records().filter((record) => record['args'] !== undefined && record['servers'] === undefined)).toHaveLength(1)
  })

  it.each<[unknown, string]>([['silent', 'timeout'], ['exit', 'no-answer'], ['oversize', 'too-large'], ['garbage', 'unreadable'], [undefined, 'refused'], [[], 'no-models']])('falls back to the three aliases when the program answers %s', async (answer, why) => {
    const r = rig({ models: answer }, { detect: { timeoutMs: 600, maxChars: 256 * 1024 } })
    const list = await r.provider.models()
    expect(list.models.map((model) => model.entry.id)).toEqual(['sonnet', 'opus', 'haiku'])
    expect(list.why).toBe(why)
    await expect.poll(() => r.fake.running()).toBe(0)
  })

  it('states counts and fixed words, and no model id the person chose, account or path', async () => {
    const r = rig()
    r.settings.setModel('haiku')
    await r.call(ask('script:plain'))
    const facts = factsOf(r.provider, r.settings)
    expect(facts).toMatchObject({ login: 'ok', plan: 'max', version: '2.1.296', calls: 1, 'outcome.end': 1, 'models-from': 'detected', 'chosen-model': 'own', paid: false })
    const text = JSON.stringify(facts)
    for (const word of ['person@', 'org', 'haiku', '/']) expect(text).not.toContain(word)
    for (const [key, value] of Object.entries(facts)) {
      expect(key).toMatch(/^[a-z][a-z0-9.-]{0,47}$/)
      if (typeof value === 'string') expect(value).toMatch(/^[A-Za-z0-9._-]{1,48}$/)
    }
  })
})

describe('a conversation kept in a running program', () => {
  const next = (request: ModelRequest, text: string): ModelRequest => ({ ...request, input: [...request.input, { role: 'assistant', parts: [{ type: 'text', text: 'Hello, world' }] }, user(text)] })

  it('goes on in the same program with only the new message, and leaves nothing running for a call with no conversation', async () => {
    const r = rig()
    const first = ask('script:plain', { conversationId: 'c1' })
    await r.call(first)
    await r.call(next(first, 'more'))
    expect(sessions(r.fake)).toHaveLength(1)
    expect(r.fake.turns().map((turn) => turn['text'])).toEqual(['script:plain', 'more'])
    await r.provider.manager.endAll()
    await r.call(ask('script:plain'))
    expect(r.provider.manager.open()).toBe(0)
    await expect.poll(() => r.fake.running()).toBe(0)
  })

  it.each<[string, Partial<ModelRequest>]>([['instructions', { instructions: 'other' }], ['model', { model: 'haiku' }], ['tools', { tools: [TOOL] }]])('starts another program when the %s differ', async (_name, change) => {
    const r = rig()
    const first = ask('script:plain', { conversationId: 'c1' })
    await r.call(first)
    await r.call({ ...next(first, 'more'), ...change })
    expect(sessions(r.fake)).toHaveLength(2)
  })

  it('goes on in the same program for a site on the space it had, and starts another after its data was cleared', async () => {
    const r = rig()
    const first = ask('script:plain', { conversationId: 'c1' })
    await r.call(first, { partition: 'space-1' })
    await r.call(next(first, 'more'), { partition: 'space-1' })
    expect(sessions(r.fake)).toHaveLength(1)
    await r.call(next(next(first, 'more'), 'again'), { partition: 'space-2' })
    expect(sessions(r.fake)).toHaveLength(2)
  })

  it('ends the programs of a space the browser retired, and of a site it ended, and no other', async () => {
    const r = rig()
    const talk = async (name: string, partition: string, siteId: string): Promise<unknown> => await r.call(ask('script:plain', { conversationId: name }), { partition, siteId })
    await talk('a', 'space-a', 'site-a')
    await talk('b', 'space-b', 'site-b')
    await talk('c', 'space-c', 'site-c')
    await r.provider.manager.forget(['space-a'], false, ['site-b'])
    expect(r.provider.manager.open()).toBe(1)
    await r.provider.manager.forget([], true, [])
    expect(r.provider.manager.open()).toBe(0)
  })

  it('refuses a second call while the conversation is being answered', async () => {
    const r = rig({}, { paid: true })
    const controller = new AbortController()
    const first = r.call(ask('script:hang', { conversationId: 'c1' }), { signal: controller.signal })
    await expect.poll(() => r.fake.turns().length).toBe(1)
    expect((await thrown(r.call(ask('again', { conversationId: 'c1' })))).platformCode).toBe('rate-limit')
    controller.abort()
    await first
  })

  it('gives the program a user\'s picture as an image block', async () => {
    const r = rig()
    const answer = await r.call({ input: [{ role: 'user', parts: [{ type: 'text', text: 'see' }, { type: 'image', mediaType: 'image/png', data: new Uint8Array(7) }] }] })
    expect(answer.text).toContain('<picture image/png 7 bytes>')
  })
})

describe('a failure', () => {
  it('of a program that crashes is told as connection, ends the session and says nothing the program said', async () => {
    const r = rig({}, { paid: true })
    const error = await thrown(r.call(ask('script:crash', { conversationId: 'c1' })))
    expect(error.platformCode).toBe('connection')
    expect(error.message).not.toContain('the program crashed')
    expect(r.provider.manager.open()).toBe(0)
  })

  it('of the plan is tried again at once when the person checks again', async () => {
    const r = rig()
    await thrown(r.call(ask('script:plan-limit')))
    await r.provider.refresh()
    expect((await r.call(ask('script:plain'))).text).toBe('Hello, world')
  })

  it('to find the program is not held: the next listing looks again', async () => {
    const r = rig()
    r.fake.refuse({ code: 'unavailable', platformCode: 'not-found' })
    expect((await r.provider.models()).why).toBe('no-program')
    r.fake.refuse(undefined)
    expect((await r.provider.models()).source).toBe('detected')
  })

  it('counts each refused start by a fixed word in the report', async () => {
    const r = rig({ slashCommands: ['config'] }, { paid: true })
    await thrown(r.call(ask('script:plain')))
    expect(factsOf(r.provider, r.settings)['refused.slash-commands-listed']).toBe(1)
  })
})

describe('the model and effort a call runs with', () => {
  it('are read again for each call: the chosen model when it names none, the named one when it does, the default for a choice the list does not hold', async () => {
    const r = rig()
    const ran = (): unknown[] => r.fake.records().filter((record) => record['settings'] !== undefined).map((record) => record['settings'].model)
    r.settings.setModel('haiku')
    await r.call(ask('a'))
    await r.call(ask('b', { model: 'default' }))
    r.settings.setModel('gone')
    await r.call(ask('c'))
    expect(ran()).toEqual(['haiku', 'default', 'default'])
  })

  it('never passes an effort with the fallback list, whose efforts are not known', async () => {
    const r = rig({ models: undefined })
    r.settings.setEffort('high')
    await r.call(ask('script:plain'))
    expect(r.fake.records().find((record) => record['settings'] !== undefined)?.['settings']).toEqual({ model: 'sonnet' })
  })
})

describe('what a call is bounded to and what is kept of it', () => {
  it('cuts an answer of a request that names no limit at the standard\'s default output, and not below it', async () => {
    const under = (DEFAULT_OUTPUT_TOKENS * STREAM_BYTES_PER_TOKEN) / 10
    expect((await rig().call(ask(`script:long:${Math.floor(under) - 20}`))).final.stopReason).toBe('end')
    expect((await rig().call(ask(`script:long:${Math.ceil(under) + 20}`))).final.stopReason).toBe('length')
  })

  it('keeps no account, path or word of a call in the package\'s storage', async () => {
    const r = rig()
    await r.call(ask('script:plain', { conversationId: 'my-conversation' }))
    expect([...r.stored.keys()].filter((key) => !['model', 'effort', 'paid'].includes(key)), 'beside the choices, the models the program said it offers').toEqual(['models'])
    expect([...r.stored.values()].join()).not.toMatch(/person@|org|\/|Hello|my-conversation|site-a/)
  })
})
