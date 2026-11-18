// test:changed reads test/integrations/claude-code-models-answer.json
import { readdirSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCallLedger } from '../../model-providers/call-ledger.js'
import { FAILURE_WORDS, failureError } from '../../model-providers/failure-kinds.js'
import type { FailureKind } from '../../model-providers/failure-kinds.js'
import { createModelHealth, USAGE_PROBE_MS } from '../../model-providers/model-health.js'
import { createClaudeProvider } from '../claude-provider.js'
import type { StartupRefusal } from '../cli-events.js'
import { parseModels } from '../detect-models.js'
import { launchArguments } from '../launch-args.js'
import { CLAUDE_CODE_ID, CLAUDE_METER_OVERHEAD, CLAUDE_MODELS, KILL_GRACE_MS, MAX_INSTRUCTIONS_CHARS } from '../limits.js'
import type { EffortLevel } from '../limits.js'
import { fallbackList, listFrom } from '../model-list.js'
import type { ClaudeModelList } from '../model-list.js'
import { createSessionManager } from '../session-manager.js'
import type { SessionManager } from '../session-manager.js'
import { RECORDED_MODELS, TIME_TOOL, alive, assistant, context, fixtureRun, picture, read, request, toolResult, unnamed, until, user, withPictures } from './fixture-support.js'
import type { FixtureRun } from './fixture-support.js'
import { STARTS_PROGRAMS_MS } from './fixture-support.js'
import { vi } from 'vitest'

vi.setConfig({ testTimeout: STARTS_PROGRAMS_MS })

let run: FixtureRun
let manager: SessionManager
let ledger: ReturnType<typeof createCallLedger>
let health: ReturnType<typeof createModelHealth>
let provider: ReturnType<typeof createClaudeProvider>
let caller = 'site:https://one.eth'
/** How many times a call asked for the program: the checks that find it and read its login are made then. */
let programAsked = 0
/** How every failed call ended, as the report counts them. */
let failures: FailureKind[] = []
/** How many answers were told to the report as kept going by usage items sent in a quiet of the program's. */
let keptAlive = 0
/** The retries the report was told the program made, by the word it gave for why. */
let retried: string[] = []
/** The models the program lists now, the effort the person chose, and what each call told of the effort it ran with. */
let list: ClaudeModelList
let chosenEffort: string | undefined
let chosenModel: string | undefined
let efforts: Array<[EffortLevel | undefined, boolean]> = []
const detected = (): ClaudeModelList => listFrom({ ok: true, models: parseModels(RECORDED_MODELS) }, undefined)

function build (over: { program?: () => Promise<never>, healthNow?: () => number, startRefused?: (why: StartupRefusal) => void } = {}): void {
  ledger = createCallLedger({ now: Date.now })
  health = createModelHealth(over.healthNow ?? Date.now)
  programAsked = 0
  failures = []
  keptAlive = 0
  retried = []
  manager = createSessionManager({ program: over.program ?? (async () => { programAsked += 1; return run.program }), env: () => ({ HOME: '/home/person', PATH: '/usr/bin' }), workDir: run.workDir, now: Date.now, ...(over.startRefused === undefined ? {} : { onStartRefused: over.startRefused }) })
  provider = createClaudeProvider({ manager, ledger, health, partiesOf: () => ({ caller }), now: Date.now, models: async () => list, heldModels: () => list, model: () => chosenModel, effort: () => chosenEffort, onEffort: (ran, dropped) => { efforts.push([ran, dropped]) }, onFailure: (kind) => { failures.push(kind) }, onKeptAlive: () => { keptAlive += 1 }, onApiRetry: (why) => { retried.push(why) } })
}

const respond = async (req: ReturnType<typeof request>, ctx = context()): Promise<ReturnType<typeof read>> => await read(await provider.call('LLM_0_1', 'respond', [req], ctx))

beforeEach(() => { run = fixtureRun(); caller = 'site:https://one.eth'; list = fallbackList('not-asked'); chosenEffort = undefined; chosenModel = undefined; efforts = []; build() })
afterEach(async () => {
  await manager.endAll()
  run.remove()
})

describe('an answer', () => {
  it('streams the program\'s text as items in order, then the usage, and ends with the stop and the same usage', async () => {
    const answer = await respond(request([user('script:plain')]))
    expect(answer.error).toBeUndefined()
    expect(answer.items.filter((item) => item.type === 'text')).toEqual([{ type: 'text', text: 'Hello' }, { type: 'text', text: ', ' }, { type: 'text', text: 'world' }])
    expect(answer.items.at(-1)).toMatchObject({ type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } })
    expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
  })

  it('starts the program with the fixed flags, the allowed environment, a private folder to work in and a file that names the bridge', async () => {
    await respond(request([user('script:plain')], { model: 'sonnet', tools: [TIME_TOOL] }))
    const [start, ...others] = run.starts()
    expect(others).toEqual([])
    expect(start?.args).toEqual(launchArguments({ model: 'sonnet', instructionsPath: start?.args[start.args.indexOf('--system-prompt-file') + 1] ?? '', bridgeConfigPath: start?.args[start.args.indexOf('--mcp-config') + 1] ?? '', toolNames: ['get_time'] }))
    expect(start?.instructions).toBe('Answer briefly.')
    expect(start?.envNames).toEqual(['HOME', 'PATH'])
    expect(start?.cwd).toContain(run.workDir)
    expect(start?.bridge.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/)
    expect(start?.bridge.authorized).toBe(true)
    if (process.platform !== 'win32') expect(start?.configMode).toBe(0o600)
  })

  it('answers a message that begins with a slash as words, and the program is given no command', async () => {
    const answer = await respond(request([user('/config permissionMode=acceptEdits model=opus')]))
    expect(answer.error).toBeUndefined()
    expect(answer.items.filter((item) => item.type === 'text').map((item) => item.type === 'text' ? item.text : '').join('')).toBe('You said: User: /config permissionMode=acceptEdits model=opus')
    expect(run.turns()).toEqual([{ pid: run.starts()[0]?.pid, text: 'User: /config permissionMode=acceptEdits model=opus', command: false }])
    expect(run.starts()[0]?.args).toContain('--disable-slash-commands')
  })

  it('leaves nothing behind for a call with no conversation: no process, no folder, no session', async () => {
    await respond(request([user('script:plain')]))
    const pid = run.starts()[0]?.pid ?? 0
    expect(await until(() => !alive(pid))).toBe(true)
    expect(manager.open()).toBe(0)
    expect(readdirSync(run.workDir)).toEqual([])
  })

  it('records the call without its content, and tells the health it was answered', async () => {
    await respond(request([user('script:plain')]))
    expect(ledger.entries()).toEqual([expect.objectContaining({ provider: CLAUDE_CODE_ID, model: 'haiku', caller: 'site:https://one.eth', destination: 'https://api.anthropic.com', outcome: 'end', inputTokens: 10, outputTokens: 4 })])
    expect(JSON.stringify(ledger.entries())).not.toMatch(/script:plain|Hello|Answer briefly/)
    expect(health.stateOf(CLAUDE_CODE_ID)).toBe('connected')
  })

  it('says what each call is counted for besides its request, for a budget that is not told what the call used', () => {
    expect(provider.meterOverhead).toBe(CLAUDE_METER_OVERHEAD)
  })

  it('cuts an answer that passes the output its request allows, ends the program as a cancel does, and counts the input the program read and the bytes written as the output', async () => {
    const answer = await respond(request([user('script:long:100')], { maxOutputTokens: 20 }))
    expect(answer.error).toBeUndefined()
    expect(answer.items.filter((item) => item.type === 'text')).toHaveLength(6)
    expect(answer.final).toEqual({ stopReason: 'length', usage: { inputTokens: 10, outputTokens: 60 } })
    const pid = run.starts()[0]?.pid ?? 0
    expect(await until(() => !alive(pid))).toBe(true)
    expect(manager.open()).toBe(0)
    expect(ledger.entries()).toEqual([expect.objectContaining({ outcome: 'length', inputTokens: 10, outputTokens: 60 })])
    expect(health.stateOf(CLAUDE_CODE_ID)).toBe('connected')
  })

  it('cuts an answer of a request that names no limit at the standard\'s default of 8,192 tokens', async () => {
    const answer = await respond(request([user('script:long:3000')]))
    expect(answer.final).toMatchObject({ stopReason: 'length', usage: { inputTokens: 10 } })
    expect(answer.final?.usage.outputTokens, 'the bytes seen when the answer was cut at 8,192 tokens of three bytes').toBeGreaterThanOrEqual(8192 * 3)
    expect(answer.final?.usage.outputTokens).toBeLessThan(8192 * 3 + 100)
    expect(answer.items.filter((item) => item.type === 'text').length).toBeLessThan(3000)
  })

  it('lists the models it offers, each able to call tools and to read pictures', async () => {
    expect(await provider.call('LLM_0_1', 'models', [], context())).toEqual(CLAUDE_MODELS)
    expect(CLAUDE_MODELS.every((model) => model.tools && model.images)).toBe(true)
    expect(provider).toMatchObject({ id: CLAUDE_CODE_ID, billing: 'subscription', codes: ['LLM_0_1'] })
  })
})

describe('the models it lists', () => {
  it('are the program\'s own when it listed them: each as an entry of `LLM_0_1` and nothing more', async () => {
    list = detected()
    const answer = await provider.call('LLM_0_1', 'models', [], context()) as Array<Record<string, unknown>>
    expect(answer).toHaveLength(14)
    expect(answer[0]).toEqual({ id: 'default', name: 'Default (recommended)', contextTokens: 200_000, outputTokens: 32_000, tools: true, images: true })
    for (const model of answer) expect(Object.keys(model).sort()).toEqual(['contextTokens', 'id', 'images', 'name', 'outputTokens', 'tools'])
    expect(JSON.stringify(answer)).not.toMatch(/Best for everyday|claude-opus-5-5|supportedEffortLevels/)
  })

  it('are the fallback list when the program did not list its own', async () => {
    list = fallbackList('timeout')
    expect(await provider.call('LLM_0_1', 'models', [], context())).toEqual(CLAUDE_MODELS)
  })
})

describe('the model a request that names none runs with', () => {
  const started = (): string | undefined => { const args = run.starts().at(-1)?.args ?? []; return args[args.indexOf('--model') + 1] }

  it('is the program\'s own `default` when it listed one', async () => {
    list = detected()
    expect((await respond(unnamed([user('script:plain')]))).error).toBeUndefined()
    expect(started()).toBe('default')
    expect(ledger.entries().at(-1)).toMatchObject({ model: 'default', outcome: 'end' })
  })

  it('is the first model the program listed when it listed no `default`', async () => {
    list = listFrom({ ok: true, models: parseModels(RECORDED_MODELS).filter((model) => model.id !== 'default') }, undefined)
    expect((await respond(unnamed([user('script:plain')]))).error).toBeUndefined()
    expect(started()).toBe('opus')
  })

  it('is `sonnet` when the program listed none, as it was before the program was asked', async () => {
    list = fallbackList('no-answer')
    expect((await respond(unnamed([user('script:plain')]))).error).toBeUndefined()
    expect(started()).toBe('sonnet')
  })

  it('does not stop a request that names a model the program lists, and refuses one it does not list, before the program is started', async () => {
    list = detected()
    expect((await respond(request([user('script:plain')], { model: 'claude-opus-4-8' }))).error).toBeUndefined()
    expect(started()).toBe('claude-opus-4-8')
    const refused = await respond(request([user('script:plain')], { model: 'gpt-9' }))
    expect(refused.error).toMatchObject({ platformCode: 'model-unavailable' })
    expect(run.starts()).toHaveLength(1)
    expect(ledger.entries().at(-1)).toMatchObject({ model: 'unlisted', outcome: 'model-unavailable' })
  })

  it('is looked up in the list as it is when the call is made, so a model the program lists now is answered', async () => {
    expect((await respond(request([user('hi')], { model: 'claude-opus-4-8' }))).error).toMatchObject({ platformCode: 'model-unavailable' })
    list = detected()
    expect((await respond(request([user('script:plain')], { model: 'claude-opus-4-8' }))).error).toBeUndefined()
  })
})

describe('the model a call runs with', () => {
  const modelOf = (): string | undefined => { const args = run.starts().at(-1)?.args ?? []; return args[args.indexOf('--model') + 1] }

  it('is the one the person chose when the request names none, and the one the request names when it does', async () => {
    list = detected()
    chosenModel = 'claude-opus-4-7'
    expect((await respond(unnamed([user('script:plain')]))).error).toBeUndefined()
    expect(modelOf()).toBe('claude-opus-4-7')
    expect(ledger.entries().at(-1)?.model, 'the record names the model that ran').toBe('claude-opus-4-7')
    await respond(request([user('script:plain')], { model: 'opus' }))
    expect(modelOf(), 'a request that names a model still gets it').toBe('opus')
  })

  it('is the program\'s default when none is chosen or the one chosen is not on the list now, and that is no error', async () => {
    list = detected()
    expect((await respond(unnamed([user('script:plain')]))).error).toBeUndefined()
    expect(modelOf()).toBe('default')
    chosenModel = 'claude-withdrawn-1'
    expect((await respond(unnamed([user('script:plain')]))).error).toBeUndefined()
    expect(modelOf()).toBe('default')
    expect(ledger.entries().at(-1)?.model).toBe('default')
  })

  it('is read again for each call, and the effort is judged on the model that runs', async () => {
    list = detected()
    chosenEffort = 'xhigh'
    chosenModel = 'claude-opus-4-6'
    await respond(unnamed([user('script:plain')]))
    expect(modelOf()).toBe('claude-opus-4-6')
    expect(run.starts().at(-1)?.args, 'a 4.6 model takes no xhigh').not.toContain('--effort')
    chosenModel = 'claude-opus-4-8'
    await respond(unnamed([user('script:plain')]))
    expect(modelOf()).toBe('claude-opus-4-8')
    expect(run.starts().at(-1)?.args).toContain('--effort')
    expect(efforts).toEqual([[undefined, true], ['xhigh', false]])
  })
})

describe('the effort a call runs with', () => {
  const effortOf = (): string | undefined => { const args = run.starts().at(-1)?.args ?? []; return args.includes('--effort') ? args[args.indexOf('--effort') + 1] : undefined }

  it('is passed as `--effort` when the person chose one and the model lists it', async () => {
    list = detected()
    chosenEffort = 'xhigh'
    expect((await respond(request([user('script:plain')], { model: 'opus' }))).error).toBeUndefined()
    expect(effortOf()).toBe('xhigh')
    expect(efforts).toEqual([['xhigh', false]])
  })

  it('is none when the person chose none: no `--effort` is passed and the model\'s own applies', async () => {
    list = detected()
    await respond(request([user('script:plain')]))
    expect(run.starts().at(-1)?.args).not.toContain('--effort')
    expect(efforts).toEqual([[undefined, false]])
  })

  it('is never passed when the model does not list it: it is left out and the call says so', async () => {
    list = detected()
    chosenEffort = 'xhigh'
    expect((await respond(request([user('script:plain')], { model: 'claude-opus-4-6' }))).error).toBeUndefined()
    expect(run.starts().at(-1)?.args).not.toContain('--effort')
    expect((await respond(request([user('script:plain')], { model: 'claude-haiku-4-5-20251001' }))).error, 'a model that takes no effort').toBeUndefined()
    expect(run.starts().at(-1)?.args).not.toContain('--effort')
    chosenEffort = 'turbo'
    await respond(request([user('script:plain')], { model: 'opus' }))
    expect(run.starts().at(-1)?.args).not.toContain('--effort')
    expect(efforts).toEqual([[undefined, true], [undefined, true], [undefined, true]])
  })

  it('is never passed with the fallback list, whose models\' efforts are not known', async () => {
    list = fallbackList('timeout')
    chosenEffort = 'high'
    await respond(request([user('script:plain')]))
    expect(run.starts().at(-1)?.args).not.toContain('--effort')
    expect(efforts).toEqual([[undefined, true]])
  })

  it('is read again for each call, and a conversation asked with another effort is answered by a new program, as it is for another model', async () => {
    list = detected()
    const first = [user('hello')]
    chosenEffort = 'low'
    await respond(request(first, { model: 'opus', conversationId: 'talk' }))
    chosenEffort = 'low'
    const second = [...first, assistant({ type: 'text', text: 'hi' }), user('and?')]
    await respond(request(second, { model: 'opus', conversationId: 'talk' }))
    expect(run.starts(), 'the same effort goes on in the same program').toHaveLength(1)
    chosenEffort = 'high'
    await respond(request([...second, assistant({ type: 'text', text: 'ok' }), user('again')], { model: 'opus', conversationId: 'talk' }))
    expect(run.starts()).toHaveLength(2)
    expect(run.starts().map((start) => start.args[start.args.indexOf('--effort') + 1])).toEqual(['low', 'high'])
    chosenEffort = undefined
    await respond(request([...second, assistant({ type: 'text', text: 'ok' }), user('again'), assistant({ type: 'text', text: 'hm' }), user('last')], { model: 'opus', conversationId: 'talk' }))
    expect(run.starts()).toHaveLength(3)
    expect(run.starts()[2]?.args).not.toContain('--effort')
  })
})

describe('a request that breaks the rules of the code', () => {
  it('is invalid before any program is started: an empty conversation, one that ends on the assistant, instructions too long, a part its message has no place for, a model it does not list', async () => {
    const cases: Array<[ReturnType<typeof request>, string]> = [
      [request([]), 'invalid'],
      [request([user('hi'), assistant({ type: 'text', text: 'hello' })]), 'invalid'],
      [request([user('hi')], { instructions: 'x'.repeat(MAX_INSTRUCTIONS_CHARS + 1) }), 'invalid'],
      [request([{ role: 'assistant', parts: [picture(1)] }, user('hi')]), 'invalid'],
      [request([user('hi'), { role: 'user', parts: [{ type: 'image', mediaType: 'image/png' }] }]), 'invalid'],
      [request([user('hi')], { model: 'gpt-9' }), 'unavailable']
    ]
    for (const [req, code] of cases) expect((await respond(req)).error?.code).toBe(code)
    expect(run.starts()).toEqual([])
  })
})

describe('the model the record names for a call', () => {
  it('is unlisted for a model the program is not offered, whatever the caller wrote, and the alias for one it is', async () => {
    for (const asked of ['gpt-9', 'alice@example.com', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed']) expect((await respond(request([user('hi')], { model: asked }))).error).toMatchObject({ platformCode: 'model-unavailable' })
    expect((await respond(request([user('hi')], { model: 'alice@example.com', instructions: 'x'.repeat(MAX_INSTRUCTIONS_CHARS + 1) }))).error).toMatchObject({ code: 'invalid' })
    expect((await respond(request([user('hi')], { model: 'opus', instructions: 'x'.repeat(MAX_INSTRUCTIONS_CHARS + 1) }))).error).toMatchObject({ code: 'invalid' })
    expect((await respond(request([user('script:plain')], { model: 'sonnet' }))).error).toBeUndefined()
    expect(ledger.entries().map((entry) => [entry.model, entry.outcome])).toEqual([['unlisted', 'model-unavailable'], ['unlisted', 'model-unavailable'], ['unlisted', 'model-unavailable'], ['unlisted', 'invalid'], ['opus', 'invalid'], ['sonnet', 'end']])
    expect(JSON.stringify(ledger.entries())).not.toMatch(/alice|0x5aAe|gpt-9/)
  })
})

describe('a tool call across two calls of respond', () => {
  it('ends the first answer with the stop tool and the call, and the second call of the conversation answers the waiting call in the same program', async () => {
    const first = await respond(request([user('script:tool')], { conversationId: 'c1', tools: [TIME_TOOL] }))
    const call = first.items.find((item) => item.type === 'toolCall')
    expect(call).toMatchObject({ type: 'toolCall', name: 'get_time', arguments: '{"query":"time"}' })
    expect(first.items.filter((item) => item.type === 'text')).toEqual([{ type: 'text', text: 'Calling the tool.' }])
    expect(first.final).toEqual({ stopReason: 'tool', usage: { inputTokens: 17, outputTokens: 6, cachedInputTokens: 7 } })
    expect(manager.open()).toBe(1)
    const pid = run.starts()[0]?.pid ?? 0
    expect(alive(pid)).toBe(true)

    const second = await respond(request([user('script:tool'), assistant({ type: 'text', text: 'Calling the tool.' }, { type: 'toolCall', id: call?.id ?? '', name: 'get_time', arguments: '{}' }), toolResult(call?.id ?? '', 'noon')], { conversationId: 'c1', tools: [TIME_TOOL] }))
    expect(second.error).toBeUndefined()
    expect(second.items.filter((item) => item.type === 'text')).toEqual([{ type: 'text', text: 'The tools said: noon' }])
    expect(second.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
    expect(ledger.entries().map(({ inputTokens, outputTokens }) => [inputTokens, outputTokens]), 'each call is counted by what its own messages used').toEqual([[17, 6], [10, 4]])
    expect(run.starts(), 'one program served both').toHaveLength(1)
    expect(alive(pid)).toBe(true)
    expect(manager.open()).toBe(1)
  })

  it('offers each of two calls made together, and takes both results', async () => {
    const first = await respond(request([user('script:two-tools')], { conversationId: 'c2', tools: [TIME_TOOL] }))
    const calls = first.items.filter((item) => item.type === 'toolCall')
    expect(calls).toHaveLength(2)
    expect(new Set(calls.map((item) => item.id)).size).toBe(2)
    const second = await respond(request([user('script:two-tools'), assistant(...calls.map((item) => ({ type: 'toolCall' as const, id: item.id ?? '', name: 'get_time', arguments: '{}' }))), toolResult(calls[0]?.id ?? '', 'one'), toolResult(calls[1]?.id ?? '', 'two')], { conversationId: 'c2', tools: [TIME_TOOL] }))
    expect(second.items.filter((item) => item.type === 'text')).toEqual([{ type: 'text', text: 'The tools said: one | two' }])
  })

  it('starts the conversation again from a transcript when the call is not what the session holds', async () => {
    const first = await respond(request([user('script:tool')], { conversationId: 'c3', tools: [TIME_TOOL] }))
    const id = first.items.find((item) => item.type === 'toolCall')?.id ?? ''
    const oldPid = run.starts()[0]?.pid ?? 0
    const changed = await respond(request([user('script:something else'), assistant({ type: 'toolCall', id, name: 'get_time', arguments: '{}' }), toolResult(id, 'noon')], { conversationId: 'c3', tools: [TIME_TOOL] }))
    expect(changed.items.filter((item) => item.type === 'text')[0]?.text).toContain('This conversation is already under way')
    expect(run.starts()).toHaveLength(2)
    expect(await until(() => !alive(oldPid))).toBe(true)
  })

  it('shares no session between callers that chose the same conversation id', async () => {
    await respond(request([user('hello')], { conversationId: 'same' }))
    caller = 'site:https://two.eth'
    await respond(request([user('hello'), assistant({ type: 'text', text: 'You said: hello' }), user('again')], { conversationId: 'same' }))
    expect(run.starts()).toHaveLength(2)
    expect(manager.open()).toBe(2)
  })
})

describe('a picture', () => {
  const say = (answer: Awaited<ReturnType<typeof respond>>): string => answer.items.filter((item) => item.type === 'text').map((item) => item.text).join('')

  it('in a tool\'s result reaches the program as an image item of the bridge\'s reply, after the text, in the program that waited for it', async () => {
    const first = await respond(request([user('script:tool')], { conversationId: 'shot', tools: [TIME_TOOL] }))
    const id = first.items.find((item) => item.type === 'toolCall')?.id ?? ''
    const second = await respond(request([user('script:tool'), assistant({ type: 'text', text: 'Calling the tool.' }, { type: 'toolCall', id, name: 'get_time', arguments: '{}' }), withPictures(toolResult(id, 'the page'), picture(300), picture(40, 'image/jpeg'))], { conversationId: 'shot', tools: [TIME_TOOL] }))
    expect(second.error).toBeUndefined()
    expect(say(second)).toBe('The tools said: the page<picture image/png 300 bytes><picture image/jpeg 40 bytes>')
    expect(run.starts(), 'the same program that waited').toHaveLength(1)
  })

  it('in the result of one of two calls made together reaches the program with the result of its own call, and the other result stays text', async () => {
    const first = await respond(request([user('script:two-tools')], { conversationId: 'shots', tools: [TIME_TOOL] }))
    const calls = first.items.filter((item) => item.type === 'toolCall')
    const second = await respond(request([user('script:two-tools'), assistant(...calls.map((item) => ({ type: 'toolCall' as const, id: item.id ?? '', name: 'get_time', arguments: '{}' }))), withPictures(toolResult(calls[0]?.id ?? '', 'one'), picture(8)), toolResult(calls[1]?.id ?? '', 'two')], { conversationId: 'shots', tools: [TIME_TOOL] }))
    expect(say(second)).toBe('The tools said: one<picture image/png 8 bytes> | two')
  })

  it('in a user\'s turn reaches the program as an image block after the text, in the first turn and in a turn that goes on', async () => {
    const first = await respond(request([withPictures(user('what is this'), picture(64))], { conversationId: 'look' }))
    expect(say(first)).toBe('You said: what is this <picture image/png 64 bytes>')
    const second = await respond(request([withPictures(user('what is this'), picture(64)), assistant({ type: 'text', text: say(first) }), withPictures(user('and this'), picture(5, 'image/webp'))], { conversationId: 'look' }))
    expect(say(second)).toBe('You said: and this <picture image/webp 5 bytes>')
    expect(run.starts(), 'the second turn went on in the same program').toHaveLength(1)
    expect(run.turns().map((turn) => turn.pictures)).toEqual([[{ mediaType: 'image/png', bytes: 64 }], [{ mediaType: 'image/webp', bytes: 5 }]])
  })

  it('is told apart by its bytes: a call that holds a different picture in the same message does not go on in a session that holds another', async () => {
    const asked = [withPictures(user('same words'), picture(9))]
    const first = await respond(request(asked, { conversationId: 'swap' }))
    const next = [withPictures(user('same words'), picture(10)), assistant({ type: 'text', text: say(first) }), user('more')]
    expect(say(await respond(request(next, { conversationId: 'swap' }))), 'the earlier message differs, so the program starts again from a transcript').toContain('was here and is not carried into this restarted conversation')
    expect(run.starts()).toHaveLength(2)
  })

  it('of an earlier message is named and not carried when the conversation starts again, and that of the last message is carried', async () => {
    const input = [withPictures(user('first'), picture(2048)), assistant({ type: 'text', text: 'seen' }), withPictures(user('and now this'), picture(33))]
    const answer = await respond(request(input, { conversationId: 'again' }))
    const turn = run.turns()[0]
    expect(turn?.text).toContain('User: first [a picture (image/png, 2 KiB) was here and is not carried into this restarted conversation]')
    expect(turn?.pictures, 'only the picture of the last message is given').toEqual([{ mediaType: 'image/png', bytes: 33 }])
    expect(say(answer)).toContain('<picture image/png 33 bytes>')
  })

  it('alone in a turn with no words is written as an image block with no empty text block, which the fixture refuses as the service does', async () => {
    const answer = await respond(request([{ role: 'user', parts: [{ type: 'text', text: '' }, picture(4)] }]))
    expect(answer.error).toBeUndefined()
    expect(say(answer)).toBe('You said:  <picture image/png 4 bytes>')
  })
})

describe('a conversation with an id', () => {
  const answered = (text: string) => assistant({ type: 'text', text })

  it('goes on in the same program with only the new message, as long as the call holds what the program holds', async () => {
    const first = await respond(request([user('hello')], { conversationId: 'talk' }))
    const said = first.items.filter((item) => item.type === 'text').map((item) => item.text).join('')
    expect(said).toBe('You said: hello')
    const second = await respond(request([user('hello'), answered(said), user('and then?')], { conversationId: 'talk' }))
    expect(second.items.filter((item) => item.type === 'text')).toEqual([{ type: 'text', text: 'You said: and then?' }])
    expect(run.starts()).toHaveLength(1)
  })

  it('starts another program when the instructions, the model or the tools differ', async () => {
    await respond(request([user('hello')], { conversationId: 'talk' }))
    const input = [user('hello'), answered('You said: hello'), user('more')]
    await respond(request(input, { conversationId: 'talk', instructions: 'Another way.' }))
    await respond(request(input, { conversationId: 'talk', instructions: 'Another way.', model: 'sonnet' }))
    await respond(request(input, { conversationId: 'talk', instructions: 'Another way.', model: 'sonnet', tools: [TIME_TOOL] }))
    expect(run.starts()).toHaveLength(4)
    expect(manager.open()).toBe(1)
  })

  it('refuses a second call while the conversation is being answered', async () => {
    const hanging = await provider.call('LLM_0_1', 'respond', [request([user('script:hang')], { conversationId: 'busy' })], context()) as AsyncGenerator
    await hanging.next()
    const second = await respond(request([user('script:plain')], { conversationId: 'busy' }))
    expect(second.error).toMatchObject({ code: 'unavailable', platformCode: 'rate-limit' })
    await hanging.return(undefined)
  })
})

describe('cancel', () => {
  it('stops the program and the process it started when the call is cancelled, and says cancelled', async () => {
    const controller = new AbortController()
    const stream = await provider.call('LLM_0_1', 'respond', [request([user('script:hang')], { conversationId: 'hang' })], context(controller.signal)) as AsyncGenerator
    const first = await stream.next()
    expect(first.value).toEqual({ type: 'text', text: 'Starting' })
    expect(await until(() => run.grandchild() !== undefined)).toBe(true)
    const pid = run.starts()[0]?.pid ?? 0
    const grandchild = run.grandchild() ?? 0
    expect(alive(pid) && alive(grandchild)).toBe(true)
    const ending = stream.next()
    controller.abort()
    expect(await ending).toMatchObject({ done: true, value: { stopReason: 'cancelled' } })
    expect(await until(() => !alive(pid) && !alive(grandchild))).toBe(true)
    expect(manager.open()).toBe(0)
    expect(ledger.entries().at(-1)).toMatchObject({ outcome: 'cancelled' })
    expect(health.stateOf(CLAUDE_CODE_ID), 'the person ending a call says nothing against the connection').toBe('connected')
  })

  it('stops a program that ignores the polite signal, only after the grace', async () => {
    run.configure({ ignoreTerm: true })
    const stream = await provider.call('LLM_0_1', 'respond', [request([user('script:hang')], { conversationId: 'stubborn' })], context()) as AsyncGenerator
    await stream.next()
    const pid = run.starts()[0]?.pid ?? 0
    const began = Date.now()
    await stream.return(undefined)
    expect(await until(() => !alive(pid))).toBe(true)
    expect(Date.now() - began, 'the polite signal alone did not do it').toBeGreaterThanOrEqual(KILL_GRACE_MS - 200)
  }, 20_000)

  it('ends the call with a timeout when its time runs out, and stops the program', async () => {
    const answer = await respond(request([user('script:hang')], { conversationId: 'slow' }), context(undefined, 1500))
    expect(answer.error).toMatchObject({ code: 'unavailable', platformCode: 'timeout' })
    expect(manager.open()).toBe(0)
    expect(health.conditionOf(CLAUDE_CODE_ID)).toMatchObject({ reason: 'timeout' })
  })
})

describe('a spent plan rests', () => {
  const spend = async (): Promise<void> => {
    expect((await respond(request([user('script:plan-limit')]))).error).toMatchObject({ platformCode: 'usage-limit' })
  }

  it('until the time the page names: a call is answered usage-limit before the program is found or started, and the time and the strikes stay as they were', async () => {
    await spend()
    const resting = health.conditionOf(CLAUDE_CODE_ID)
    expect(resting).toMatchObject({ state: 'usage-limit', strikes: 1 })
    expect(resting?.probeAt).toBeGreaterThan(Date.now())
    expect(run.starts()).toHaveLength(1)
    expect(programAsked).toBe(1)
    for (const script of ['script:plain', 'script:plan-limit']) {
      const held = await respond(request([user(script)], { conversationId: 'held' }))
      expect(held.items).toEqual([])
      expect(held.error).toMatchObject({ code: 'unavailable', platformCode: 'usage-limit', message: FAILURE_WORDS['usage-limit'] })
    }
    expect(run.starts(), 'no program was started').toHaveLength(1)
    expect(programAsked, 'the program was not even looked for').toBe(1)
    expect(manager.open()).toBe(0)
    expect(health.conditionOf(CLAUDE_CODE_ID), 'a call that was held moves neither the time nor the count').toEqual(resting)
  })

  it('and counts every call it answered usage-limit in the record and in the failures a report states', async () => {
    await spend()
    await respond(request([user('script:plain')]))
    await respond(request([user('script:plain')]))
    expect(ledger.entries().map((entry) => entry.outcome)).toEqual(['usage-limit', 'usage-limit', 'usage-limit'])
    expect(failures).toEqual(['usage-limit', 'usage-limit', 'usage-limit'])
  })

  it('until the time passes: the first call at the time starts the program, and its answer clears the condition', async () => {
    let at = Date.now()
    build({ healthNow: () => at })
    await spend()
    at += USAGE_PROBE_MS - 1
    expect((await respond(request([user('script:plain')]))).error).toMatchObject({ platformCode: 'usage-limit' })
    expect(run.starts()).toHaveLength(1)
    at += 1
    const answer = await respond(request([user('script:plain')]))
    expect(answer.final).toMatchObject({ stopReason: 'end' })
    expect(run.starts()).toHaveLength(2)
    expect(health.stateOf(CLAUDE_CODE_ID)).toBe('connected')
  })

  it('until the person asks again: the next call after resume starts the program, and a plan still spent rests again for the full spacing', async () => {
    let at = Date.now()
    build({ healthNow: () => at })
    await spend()
    health.resume(CLAUDE_CODE_ID)
    const answer = await respond(request([user('script:plain')]))
    expect(answer.final).toMatchObject({ stopReason: 'end' })
    expect(run.starts()).toHaveLength(2)

    await spend()
    at += 1_000
    health.resume(CLAUDE_CODE_ID)
    await spend()
    expect(health.conditionOf(CLAUDE_CODE_ID)?.probeAt).toBe(at + USAGE_PROBE_MS)
    expect((await respond(request([user('script:plain')]))).error).toMatchObject({ platformCode: 'usage-limit' })
    expect(run.starts()).toHaveLength(4)
  })

  it('and does not hide a failure of another kind: a connection that fails or needs a sign-in is still asked', async () => {
    expect((await respond(request([user('script:signed-out')]))).error).toMatchObject({ platformCode: 'auth' })
    expect((await respond(request([user('script:plain')]))).final).toMatchObject({ stopReason: 'end' })
    expect(run.starts()).toHaveLength(2)
  })
})

describe('a conversation id', () => {
  /** The keys the manager was given for each call, from a manager that holds no session. */
  function keysOf (): Array<string | undefined> {
    const keys: Array<string | undefined> = []
    const none: SessionManager = { ...manager, lease: async (_request, _model, _effort, key) => { keys.push(key); throw failureError('connection') } }
    provider = createClaudeProvider({ manager: none, ledger, health, partiesOf: () => ({ caller }), now: Date.now, models: async () => list, heldModels: () => list })
    return keys
  }
  const ask = async (conversationId?: string): Promise<void> => {
    await respond(request([user('hello')], conversationId === undefined ? {} : { conversationId }))
  }

  it('is a key of the caller before the manager sees it: the same for one caller twice, another for a caller that chose the same id, and none for a call with no id', async () => {
    const keys = keysOf()
    await ask('talk')
    await ask('talk')
    caller = 'site:https://two.eth'
    await ask('talk')
    await ask()
    const [first, again, other, none] = keys
    expect(first).toBeDefined()
    expect(again).toBe(first)
    expect(other).toBeDefined()
    expect(other).not.toBe(first)
    expect(none).toBeUndefined()
    for (const key of [first, other]) {
      expect(key).not.toContain('talk')
      expect(key).not.toMatch(/one\.eth|two\.eth/)
    }
  })
})

describe('failures are kinds', () => {
  it('maps a spent plan to usage-limit, a signed-out program to auth and a crash to connection, and ends the session', async () => {
    const plan = await respond(request([user('script:plan-limit')], { conversationId: 'f1' }))
    expect(plan.error).toMatchObject({ code: 'unavailable', platformCode: 'usage-limit' })
    expect(health.conditionOf(CLAUDE_CODE_ID)).toMatchObject({ state: 'usage-limit', reason: 'usage-limit' })
    health.resume(CLAUDE_CODE_ID)
    const out = await respond(request([user('script:signed-out')], { conversationId: 'f2' }))
    expect(out.error).toMatchObject({ platformCode: 'auth' })
    expect(health.conditionOf(CLAUDE_CODE_ID)).toMatchObject({ state: 'needs-sign-in' })
    const crash = await respond(request([user('script:crash')], { conversationId: 'f3' }))
    expect(crash.error).toMatchObject({ platformCode: 'connection' })
    expect(ledger.entries().map((entry) => entry.outcome)).toEqual(['usage-limit', 'auth', 'connection'])
    expect(manager.open()).toBe(0)
    expect((await respond(request([user('script:plain')]))).final).toMatchObject({ stopReason: 'end' })
    expect(health.stateOf(CLAUDE_CODE_ID)).toBe('connected')
  })

  it('carries a failure of the checks before a start as the kind the check gave, and starts no program', async () => {
    build({ program: async () => { throw failureError('auth') } })
    const answer = await respond(request([user('script:plain')]))
    expect(answer.error).toMatchObject({ code: 'unavailable', platformCode: 'auth' })
    expect(run.starts()).toEqual([])
    expect(ledger.entries().at(-1)).toMatchObject({ outcome: 'auth' })
  })

  it('refuses a program whose first event does not match what was asked: a key behind the login, or a bridge that did not connect', async () => {
    run.configure({ apiKeySource: 'ANTHROPIC_API_KEY' })
    expect((await respond(request([user('script:plain')]))).error).toMatchObject({ platformCode: 'rejected' })
    run.configure({ bridgeFails: true })
    expect((await respond(request([user('script:plain')]))).error).toMatchObject({ platformCode: 'rejected' })
    expect(manager.open()).toBe(0)
  })

  it('refuses a program whose first event lists a slash command or a skill although it was started without them, says why, and ends it', async () => {
    const told: StartupRefusal[] = []
    build({ startRefused: (why) => { told.push(why) } })
    run.configure({ slashCommands: ['config', 'help'] })
    expect((await respond(request([user('script:plain')]))).error).toMatchObject({ code: 'unavailable', platformCode: 'rejected' })
    run.configure({ skills: ['review'] })
    expect((await respond(request([user('script:plain')]))).error).toMatchObject({ platformCode: 'rejected' })
    run.configure({ apiKeySource: 'ANTHROPIC_API_KEY' })
    expect((await respond(request([user('script:plain')]))).error).toMatchObject({ platformCode: 'rejected' })
    expect(told).toEqual(['slash-commands-listed', 'slash-commands-listed', 'api-key-behind-login'])
    expect(manager.open()).toBe(0)
    expect(ledger.entries().map((entry) => entry.outcome)).toEqual(['rejected', 'rejected', 'rejected'])
  })

  it('says nothing the program said in the error it throws', async () => {
    const answer = await respond(request([user('script:plan-limit')]))
    expect(JSON.stringify(answer.error)).not.toMatch(/resets at|Claude usage limit/)
  })
})

describe('an answer whose program thinks for longer than the interval of the quiet', () => {
  it('says so with a usage item before the thought is over, the answer and its usage are as they were, and the report is told once', async () => {
    const answer = await respond(request([user('script:thinking-for:7')]))
    expect(answer.error).toBeUndefined()
    expect(answer.items.map((item) => item.type)).toEqual(['usage', 'reasoning', 'text', 'text', 'text', 'usage'])
    expect(answer.items[0]).toEqual({ type: 'usage', usage: { inputTokens: 10, outputTokens: 1 } })
    expect(answer.items[1]).toEqual({ type: 'reasoning', text: '' })
    expect(answer.items.filter((item) => item.type === 'text').map((item) => item.text).join('')).toBe('Hello, world')
    expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
    expect(answer.items.at(-1)).toEqual({ type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } })
    expect(keptAlive).toBe(1)
    const [recorded] = ledger.entries()
    expect(recorded).toMatchObject({ inputTokens: 10, outputTokens: 4, outcome: 'end' })
  })

  it('tells the report nothing for an answer whose program was not quiet', async () => {
    const answer = await respond(request([user('script:thinking')]))
    expect(answer.items.map((item) => item.type)).toEqual(['reasoning', 'text', 'text', 'text', 'usage'])
    expect(keptAlive).toBe(0)
  })
})

describe('an answer whose program retries a request of its own for longer than the interval of the quiet', () => {
  it('says so with a usage item before the answer starts, the answer is as it was without the retries, and the report is told of each retry and once of the answer kept', async () => {
    const answer = await respond(request([user('script:retry-for:7')]))
    expect(answer.error).toBeUndefined()
    expect(answer.items.map((item) => item.type)).toEqual(['usage', 'text', 'text', 'text', 'usage'])
    expect(answer.items[0], 'nothing of the answer was counted yet').toEqual({ type: 'usage', usage: { inputTokens: 0, outputTokens: 0 } })
    expect(answer.items.filter((item) => item.type === 'text').map((item) => item.text).join('')).toBe('Hello, world')
    expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })
    expect(retried).toEqual(['overloaded', 'rate_limit', 'overloaded', 'rate_limit', 'overloaded', 'rate_limit', 'overloaded'])
    expect(keptAlive).toBe(1)
    expect(ledger.entries()[0]).toMatchObject({ outcome: 'end' })
  })

  it('tells the report of the retries of an answer that was over before the interval, and of no answer kept', async () => {
    const answer = await respond(request([user('script:retry-for:2')]))
    expect(answer.items.map((item) => item.type)).toEqual(['text', 'text', 'text', 'usage'])
    expect(retried).toEqual(['overloaded', 'rate_limit'])
    expect(keptAlive).toBe(0)
  })
})
