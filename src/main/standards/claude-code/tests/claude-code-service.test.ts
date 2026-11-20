// test:changed reads test/integrations/claude-code-models-answer.json
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCallLedger } from '../../model-providers/call-ledger.js'
import { isModelRowId } from '../../model-providers/connection.js'
import { createModelHealth } from '../../model-providers/model-health.js'
import type { ModelPlaces } from '../../model-providers/model-service.js'
import type { CodeProvider } from '../../standard-router.js'
import { CLAUDE_ROW_ID, createClaudeCodeService } from '../claude-code-service.js'
import type { ClaudeCodeService } from '../claude-code-service.js'
import { createConnectionFlag } from '../connection-flag.js'
import type { ConnectionFlag } from '../connection-flag.js'
import { CLAUDE_CODE_ID } from '../limits.js'
import type { PreflightResult } from '../preflight.js'
import type { Program } from '../program-finder.js'
import type { ModelRequest } from '../../model-providers/model-types.js'
import { RECORDED_MODELS, context, read, request, unnamed, user } from './fixture-support.js'
import { fixtureRun } from './fixture-support.js'
import type { FixtureRun } from './fixture-support.js'
import { STARTS_PROGRAMS_MS } from './fixture-support.js'
import { vi } from 'vitest'

vi.setConfig({ testTimeout: STARTS_PROGRAMS_MS })

let dir: string
let run: FixtureRun
let providers: CodeProvider[]
let bound: Array<{ rowId: string, providerId: string, removed: boolean }>
let rows: Array<{ id: string }>
let retired: string[]
let outcome: PreflightResult
let checks: number
let service: ClaudeCodeService

const places = (): ModelPlaces => ({
  addProvider: (provider) => { providers.push(provider) },
  removeProvider: (id) => { providers = providers.filter((provider) => provider.id !== id) },
  bind: (rowId, providerId) => {
    const entry = { rowId, providerId, removed: false }
    bound.push(entry)
    return () => { entry.removed = true }
  },
  seedRows: (made) => { rows.push(...made) },
  retireRows: (ids) => { retired.push(...ids) }
})

const good = (program: Program): PreflightResult => ({ ok: true, program, plan: 'max' })

function make (privateSession = false, over: { flag?: (real: ConnectionFlag) => ConnectionFlag } = {}): ClaudeCodeService {
  const real = createConnectionFlag(join(dir, 'claude-code-connection.json'), privateSession)
  return createClaudeCodeService({
    places: places(),
    ledger: createCallLedger({ now: Date.now }),
    health: createModelHealth(Date.now),
    flag: over.flag?.(real) ?? real,
    partiesOf: () => ({ caller: 'https://one.eth' }),
    now: Date.now,
    check: async () => { checks += 1; return outcome },
    env: () => ({}),
    workDir: run.workDir
  })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-claude-service-'))
  run = fixtureRun()
  providers = []
  bound = []
  rows = []
  retired = []
  checks = 0
  outcome = good(run.program)
  service = make()
})
afterEach(async () => {
  await service.endAll()
  run.remove()
  rmSync(dir, { recursive: true, force: true })
})

describe('connecting', () => {
  it('keeps nothing until every check passes, then makes the provider, the row and the flag', async () => {
    outcome = { ok: false, code: 'api-key-login', words: 'Claude Code is signed in with an API key.', kind: 'auth', program: run.program }
    expect(await service.connect()).toEqual({ ok: false, code: 'api-key-login', words: 'Claude Code is signed in with an API key.' })
    expect(providers).toEqual([])
    expect(rows).toEqual([])
    expect(existsSync(join(dir, 'claude-code-connection.json'))).toBe(false)
    expect(service.view().connected).toBe(false)

    outcome = good(run.program)
    const result = await service.connect()
    expect(result).toMatchObject({ ok: true, view: { connected: true, state: 'connected', rowId: CLAUDE_ROW_ID, lastCheck: { ok: true, code: 'ok', plan: 'max', version: '2.1.296', pathKind: 'test-program' } } })
    expect(providers.map((provider) => provider.id)).toEqual([CLAUDE_CODE_ID])
    expect(bound).toEqual([{ rowId: CLAUDE_ROW_ID, providerId: CLAUDE_CODE_ID, removed: false }])
    expect(rows).toEqual([expect.objectContaining({ id: CLAUDE_ROW_ID, provides: ['LLM_0_1'], builtIn: true, type: 'network-node' })])
    expect(isModelRowId(CLAUDE_ROW_ID)).toBe(true)
  })

  it('keeps one flag with the time and nothing else: no path, no account, no login', async () => {
    await service.connect()
    const text = readFileSync(join(dir, 'claude-code-connection.json'), 'utf8')
    expect(Object.keys(JSON.parse(text))).toEqual(['version', 'connectedAt'])
    expect(text).not.toMatch(/claude|max|person@/)
  })

  it('is a no-op when already connected, and runs no second check', async () => {
    await service.connect()
    await service.connect()
    expect(checks).toBe(1)
    expect(providers).toHaveLength(1)
  })

  it('keeps nothing in a private session: the flag is in memory alone', async () => {
    service = make(true)
    await service.connect()
    expect(existsSync(join(dir, 'claude-code-connection.json'))).toBe(false)
    expect(service.view().connected).toBe(true)
  })
})

describe('starting', () => {
  it('makes the provider and the row of a connection kept before, and runs no check at start', async () => {
    await service.connect()
    providers = []
    rows = []
    service = make()
    service.start()
    expect(providers.map((provider) => provider.id)).toEqual([CLAUDE_CODE_ID])
    expect(rows).toHaveLength(1)
    expect(service.view().connected).toBe(true)
    expect(checks).toBe(1)
  })

  it('makes nothing when the person never connected', () => {
    service.start()
    expect(providers).toEqual([])
    expect(service.view()).toMatchObject({ connected: false })
    expect(service.status()).toBeUndefined()
  })

  it('removes the private folders a crash left, and only those', () => {
    mkdirSync(join(run.workDir, 'run-abc123'))
    mkdirSync(join(run.workDir, 'other'))
    service.start()
    expect(existsSync(join(run.workDir, 'run-abc123'))).toBe(false)
    expect(existsSync(join(run.workDir, 'other'))).toBe(true)
  })
})

describe('disconnecting', () => {
  it('ends the sessions first, then takes away the provider, the row, the health, the record and the flag', async () => {
    await service.connect()
    const provider = providers[0]
    const stream = await provider?.call('LLM_0_1', 'respond', [request([user('hello')], { conversationId: 'c' })], context())
    await read(stream)
    expect(service.view().sessions).toBe(1)
    await service.disconnect()
    expect(service.view()).toMatchObject({ connected: false, sessions: 0, lastCheck: undefined })
    expect(providers).toEqual([])
    expect(bound[0]?.removed).toBe(true)
    expect(retired).toEqual([CLAUDE_ROW_ID])
    expect(existsSync(join(dir, 'claude-code-connection.json'))).toBe(false)
    expect(service.status()).toBeUndefined()
    const again = make()
    again.start()
    expect(again.view().connected).toBe(false)
  })
})

describe('the row\'s condition and the report', () => {
  it('shows a failed check of a connected program as a state of the row, and clears it at the next good one', async () => {
    await service.connect()
    outcome = { ok: false, code: 'not-signed-in', words: 'Claude Code is not signed in.', kind: 'auth', program: run.program }
    expect(await service.check()).toMatchObject({ ok: false, code: 'not-signed-in' })
    expect(service.conditionOf(CLAUDE_ROW_ID)).toMatchObject({ state: 'needs-sign-in', strikes: 1 })
    expect(service.view()).toMatchObject({ state: 'needs-sign-in', reason: 'auth' })
    outcome = good(run.program)
    await service.check()
    expect(service.conditionOf(CLAUDE_ROW_ID)).toBeUndefined()
    expect(service.conditionOf('builtin:model-000000000000')).toBeUndefined()
  })

  it('tells listeners of every change', async () => {
    let told = 0
    service.onChange(() => { told += 1 })
    await service.connect()
    await service.check()
    await service.disconnect()
    expect(told).toBeGreaterThanOrEqual(3)
  })

  it('states the connection for a bug report with kinds and counts alone', async () => {
    await service.connect()
    const stream = await providers[0]?.call('LLM_0_1', 'respond', [request([user('script:plan-limit')])], context())
    await read(stream)
    const status = service.status()
    expect(status).toMatchObject({ kind: 'claude-code', billing: 'subscription', local: true, models: 3, state: 'usage-limit', reason: 'usage-limit', calls: 1, outcomes: { 'usage-limit': 1 }, siteCalls: { 'usage-limit': 1 }, program: { pathKind: 'test-program', version: '2.1.296', login: 'ok', plan: 'max', sessions: 0, bridgeRefused: {}, sessionsRefused: {} } })
    expect(JSON.stringify(status)).not.toMatch(/script:plan-limit|resets at|person@|org-1|orivon-claude-fixture/)
  })
})

describe('the sessions it refused, for a bug report', () => {
  it('counts each refused start by a fixed word: a program that is not the person\'s, one that lists commands, a login that changed', async () => {
    await service.connect()
    expect(service.status()?.program.sessionsRefused).toEqual({})
    outcome = { ok: false, code: 'not-yours', words: 'The Claude Code on this computer belongs to another user.', kind: 'connection', program: run.program }
    await read(await providers[0]?.call('LLM_0_1', 'respond', [request([user('hello')])], context()))
    await read(await providers[0]?.call('LLM_0_1', 'respond', [request([user('hello')])], context()))
    outcome = good(run.program)
    run.configure({ slashCommands: ['config'] })
    const refused = await read(await providers[0]?.call('LLM_0_1', 'respond', [request([user('hello')])], context()))
    expect(refused.error).toMatchObject({ platformCode: 'rejected' })
    outcome = { ok: false, code: 'api-key-login', words: 'Claude Code is signed in with an API key.', kind: 'auth', program: run.program }
    await read(await providers[0]?.call('LLM_0_1', 'respond', [request([user('hello')])], context()))
    const status = service.status()
    expect(status?.program.sessionsRefused).toEqual({ 'not-yours': 2, 'slash-commands-listed': 1, 'api-key-login': 1 })
    expect(JSON.stringify(status)).not.toMatch(/belongs to another|signed in with an API key|orivon-claude-fixture/)
  })

  it('counts nothing for a check the person asked for, which starts no session', async () => {
    await service.connect()
    outcome = { ok: false, code: 'not-yours', words: 'x', kind: 'connection', program: run.program }
    await service.check()
    expect(service.status()?.program.sessionsRefused).toEqual({})
  })

  it('starts counting again from nothing after a disconnect and a new connection', async () => {
    await service.connect()
    outcome = { ok: false, code: 'not-yours', words: 'x', kind: 'connection', program: run.program }
    await read(await providers[0]?.call('LLM_0_1', 'respond', [request([user('hello')])], context()))
    await service.disconnect()
    outcome = good(run.program)
    await service.connect()
    expect(service.status()?.program.sessionsRefused).toEqual({})
  })
})

describe('what the Models page is told of the connection', () => {
  async function atItsLimit (): Promise<void> {
    await service.connect()
    const stream = await providers[0]?.call('LLM_0_1', 'respond', [request([user('script:plan-limit')])], context())
    await read(stream)
  }

  it('says since when a usage limit was reached and when the program is asked again, never when the limit lifts', async () => {
    await service.connect()
    expect(service.view()).not.toHaveProperty('since')
    await atItsLimit()
    const view = service.view()
    expect(view).toMatchObject({ state: 'usage-limit', reason: 'usage-limit' })
    expect(view.since).toBeTypeOf('number')
    expect(view.retryAt).toBeGreaterThan(view.since ?? 0)
    expect(JSON.stringify(view)).not.toMatch(/resets at|person@|org-1/)
  })

  it('lets a call through again at once when the person asks to try again, and only while it is connected', async () => {
    await service.disconnect()
    expect(() => { service.resume() }).not.toThrow()
    await atItsLimit()
    const before = service.view().retryAt ?? 0
    service.resume()
    expect(service.view().retryAt).toBeLessThanOrEqual(before)
    expect(service.view().state).toBe('usage-limit')
  })

  it('rests a spent plan: a call is answered usage-limit and counted in the report with no check made and no program started, until Try again now or a check that passes', async () => {
    const ask = async (script: string) => await read(await providers[0]?.call('LLM_0_1', 'respond', [request([user(script)])], context()))
    await atItsLimit()
    const resting = service.view()
    const [checked, started] = [checks, run.starts().length]
    for (let held = 0; held < 2; held += 1) expect((await ask('script:plain')).error).toMatchObject({ code: 'unavailable', platformCode: 'usage-limit' })
    expect(checks, 'the program was not looked for').toBe(checked)
    expect(run.starts(), 'the program was not started').toHaveLength(started)
    expect(service.view(), 'a held call moves nothing the page shows').toMatchObject({ state: 'usage-limit', retryAt: resting.retryAt, since: resting.since })
    expect(service.conditionOf(CLAUDE_ROW_ID)).toMatchObject({ strikes: 1 })
    expect(service.status()).toMatchObject({ calls: 3, outcomes: { 'usage-limit': 3 }, siteCalls: { 'usage-limit': 3 } })

    service.resume()
    expect((await ask('script:plain')).final).toMatchObject({ stopReason: 'end' })
    expect(service.view().state).toBe('connected')
    expect((await ask('script:plan-limit')).error).toMatchObject({ platformCode: 'usage-limit' })
    expect((await ask('script:plain')).error).toMatchObject({ platformCode: 'usage-limit' })
    await service.check()
    expect((await ask('script:plain')).final).toMatchObject({ stopReason: 'end' })
  })

  it('counts the calls of the program from a time on, and none when it was asked nothing', async () => {
    await service.connect()
    expect(service.usageSince(0)).toBeUndefined()
    await atItsLimit()
    expect(service.usageSince(0)).toMatchObject({ calls: 1 })
    expect(service.usageSince(Date.now() + 60_000)).toBeUndefined()
  })
})

describe('the models of the program', () => {
  const ask = async (text: string, over: Partial<ModelRequest> = {}): Promise<Awaited<ReturnType<typeof read>>> => await read(await providers[0]?.call('LLM_0_1', 'respond', [(over.model === undefined ? unnamed : request)([user(text)], over)], context()))
  const modelOfStart = (at = -1): string | undefined => { const args = run.starts().at(at)?.args ?? []; return args[args.indexOf('--model') + 1] }

  it('are the fallback list, not asked, until the program is asked', async () => {
    await service.connect()
    expect(service.view().modelList).toMatchObject({ source: 'not-asked', defaultId: 'sonnet' })
    expect(service.status()).toMatchObject({ models: 3, program: { modelsFrom: 'not-asked', modelsFallback: '', defaultModel: 'not-asked' } })
    expect(run.asks()).toEqual([])
  })

  it('are asked of the program once, kept for its path and version, and listed by the provider as the program lists them', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    let told = 0
    service.onChange(() => { told += 1 })
    const first = await service.models()
    expect(first).toMatchObject({ source: 'detected', why: '', defaultId: 'default' })
    expect(first.models).toHaveLength(14)
    expect(told, 'the screens that show them are told').toBeGreaterThan(0)
    expect(await service.models()).toBe(first)
    expect(run.asks(), 'asked once, with the program the last check found').toHaveLength(1)
    expect(checks, 'no other check was made to find the program').toBe(1)
    expect(service.view().modelList).toBe(first)
    expect((await providers[0]?.call('LLM_0_1', 'models', [], context()) as Array<{ id: string }>).map((model) => model.id)).toEqual(first.models.map((model) => model.entry.id))
    expect(run.asks()).toHaveLength(1)
  })

  it('start a call that names none with the program\'s own `default`, and a call that names one with that one', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    expect((await ask('script:plain')).final).toMatchObject({ stopReason: 'end' })
    expect(modelOfStart()).toBe('default')
    expect((await ask('script:plain', { model: 'claude-opus-4-7' })).final).toMatchObject({ stopReason: 'end' })
    expect(modelOfStart()).toBe('claude-opus-4-7')
    expect(run.asks(), 'asked for the first call and not again').toHaveLength(1)
  })

  it('are the fallback list when the program does not take the question, and a call that names none runs with `sonnet`', async () => {
    await service.connect()
    expect((await ask('script:plain')).final).toMatchObject({ stopReason: 'end' })
    expect(modelOfStart()).toBe('sonnet')
    expect(service.view().modelList).toMatchObject({ source: 'fallback', why: 'refused' })
    expect(service.status()).toMatchObject({ models: 3, program: { modelsFrom: 'fallback', modelsFallback: 'refused', defaultModel: 'fallback' } })
    expect(run.asks()).toHaveLength(1)
    await ask('script:plain')
    expect(run.asks(), 'a program that gave no list is not asked for every call').toHaveLength(1)
  })

  it('are asked again for a new version of the program, and not for the same one', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    await service.models()
    await service.check()
    await service.models()
    expect(run.asks()).toHaveLength(1)
    outcome = good({ ...run.program, version: '2.1.400' })
    await service.check()
    await service.models()
    expect(run.asks()).toHaveLength(2)
  })

  it('are asked again when the person says detect again, which shows what the program lists now', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    const first = await service.models()
    run.configure({ models: RECORDED_MODELS.slice(0, 3) })
    expect(await service.models(), 'held until asked again').toBe(first)
    const again = await service.detectAgain()
    expect(again.models.map((model) => model.entry.id)).toEqual(['default', 'opus', 'claude-fable-5-2'])
    expect(run.asks()).toHaveLength(2)
    expect(service.view().modelList).toBe(again)
  })

  it('are the fallback list for a program that cannot be found, and that is not held: the next listing looks for it again', async () => {
    outcome = { ok: false, code: 'not-found', words: 'Claude Code was not found.', kind: 'connection' }
    expect(await service.models()).toMatchObject({ source: 'fallback', why: 'no-program', defaultId: 'sonnet' })
    outcome = good(run.program)
    run.configure({ models: RECORDED_MODELS })
    expect(await service.models()).toMatchObject({ source: 'detected' })
    expect(run.asks()).toHaveLength(1)
  })

  it('go back to not asked when the person disconnects', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    await service.models()
    await service.disconnect()
    expect(service.view().modelList.source).toBe('not-asked')
    await service.connect()
    expect(service.view().modelList.source).toBe('not-asked')
    await service.models()
    expect(run.asks(), 'asked again').toHaveLength(2)
    await service.disconnect()
    expect(service.status()).toBeUndefined()
  })

  it('are stated for a bug report by where they come from, why they fell back, their count and the id a call that names none runs with, and by no word of what the program said', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    await ask('script:plain')
    const status = service.status()
    expect(status).toMatchObject({ models: 14, program: { modelsFrom: 'detected', modelsFallback: '', defaultModel: 'default', efforts: { none: 1 }, effortsDropped: 0, answersKeptAlive: 0, apiRetries: 0, apiRetriesBy: {} } })
    expect(JSON.stringify(status)).not.toMatch(/Best for everyday|Efficient for routine|Opus 5\.5|Default \(recommended\)|claude-opus-5-5/)
  })

  it('state the effort each call ran with, and how many were left out because their model does not list it', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    expect(await service.choose({ effort: 'high' })).toEqual({ ok: true })
    await ask('script:plain', { model: 'opus' })
    await ask('script:plain', { model: 'opus' })
    expect(run.starts().at(-1)?.args).toContain('--effort')
    await ask('script:plain', { model: 'claude-haiku-4-5-20251001' })
    expect(await service.choose({ effort: null })).toEqual({ ok: true })
    await ask('script:plain', { model: 'opus' })
    expect(service.status()?.program).toMatchObject({ efforts: { high: 2, none: 2 }, effortsDropped: 1 })
    await service.disconnect()
    await service.connect()
    expect(service.status()?.program).toMatchObject({ efforts: {}, effortsDropped: 0, answersKeptAlive: 0, apiRetries: 0, apiRetriesBy: {} })
  })
})

describe('what the person chose for the connection', () => {
  const ask = async (text: string, over: Partial<ModelRequest> = {}): Promise<Awaited<ReturnType<typeof read>>> => await read(await providers[0]?.call('LLM_0_1', 'respond', [(over.model === undefined ? unnamed : request)([user(text)], over)], context()))
  const asked = (): string => { const args = run.starts().at(-1)?.args ?? []; return args[args.indexOf('--model') + 1] ?? '' }
  const effortAsked = (): string | undefined => { const args = run.starts().at(-1)?.args ?? []; return args.includes('--effort') ? args[args.indexOf('--effort') + 1] : undefined }

  it('is checked against the models the program lists, asking the program first when none are held', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    expect(await service.choose({ model: 'claude-opus-4-6', effort: 'max' })).toEqual({ ok: true })
    expect(run.asks(), 'asked once, for the choice').toHaveLength(1)
    expect(service.view().choice).toEqual({ model: 'claude-opus-4-6', effort: 'max' })
    expect(await service.choose({ model: 'gpt-9' })).toEqual({ ok: false, reason: 'unknown-model' })
    expect(await service.choose({ effort: 'xhigh' }), 'a 4.6 model takes no xhigh').toEqual({ ok: false, reason: 'no-effort' })
    expect(await service.choose({ model: 'claude-haiku-4-5-20251001', effort: 'low' }), 'a model that takes no effort').toEqual({ ok: false, reason: 'no-effort' })
    expect(service.view().choice, 'a refused change changes nothing').toEqual({ model: 'claude-opus-4-6', effort: 'max' })
  })

  it('runs a call that names none with the model chosen, at the effort chosen, and a call that names a model with that one', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    await service.choose({ model: 'claude-opus-4-8', effort: 'xhigh' })
    expect((await ask('script:plain')).final).toMatchObject({ stopReason: 'end' })
    expect(asked()).toBe('claude-opus-4-8')
    expect(effortAsked()).toBe('xhigh')
    await ask('script:plain', { model: 'claude-haiku-4-5-20251001' })
    expect(asked()).toBe('claude-haiku-4-5-20251001')
    expect(effortAsked(), 'a model that takes no effort is asked for none').toBeUndefined()
    await service.choose({ model: null, effort: null })
    await ask('script:plain')
    expect(asked(), 'the program\'s own default again').toBe('default')
    expect(effortAsked()).toBeUndefined()
  })

  it('is kept in the flag\'s file beside the connection, with no word of what the program said of its models, and is read again at the next start', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    await service.choose({ model: 'opus', effort: 'high' })
    const file = JSON.parse(readFileSync(join(dir, 'claude-code-connection.json'), 'utf8')) as Record<string, unknown>
    expect(Object.keys(file).sort()).toEqual(['connectedAt', 'effort', 'model', 'version'])
    expect(file).toMatchObject({ model: 'opus', effort: 'high' })
    const next = make()
    next.start()
    expect(next.view().choice).toEqual({ model: 'opus', effort: 'high' })
    await next.disconnect()
  })

  it('is forgotten with the connection, and a new connection starts with none', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    await service.choose({ model: 'opus' })
    await service.disconnect()
    expect(service.view().choice).toEqual({})
    expect(existsSync(join(dir, 'claude-code-connection.json'))).toBe(false)
    await service.connect()
    expect(service.view().choice).toEqual({})
    expect(await service.choose({ model: 'opus' })).toEqual({ ok: true })
    await service.disconnect()
    expect(await service.choose({ model: 'opus' }), 'nothing to choose for').toEqual({ ok: false, reason: 'unknown-connection' })
  })

  it('is not applied when the program no longer lists the model, and the next change forgets it', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    await service.choose({ model: 'claude-opus-4-7', effort: 'xhigh' })
    run.configure({ models: RECORDED_MODELS.slice(0, 3) })
    await service.detectAgain()
    expect(service.status()?.choice).toEqual({ model: 'not-listed', effort: 'xhigh' })
    expect((await ask('script:plain')).final).toMatchObject({ stopReason: 'end' })
    expect(asked(), 'the default runs').toBe('default')
    expect(service.view().choice, 'what was chosen is still there to be shown').toEqual({ model: 'claude-opus-4-7', effort: 'xhigh' })
    expect(await service.choose({ effort: 'low' })).toEqual({ ok: true })
    expect(service.view().choice).toEqual({ effort: 'low' })
  })

  it('is stated for a bug report as whether a model is chosen and listed and which effort, and never the id of the model', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    await service.models()
    expect(service.status()?.choice).toEqual({ model: 'none', effort: 'default' })
    await service.choose({ model: 'claude-opus-4-7', effort: 'max' })
    expect(service.status()?.choice).toEqual({ model: 'listed', effort: 'max' })
    expect(JSON.stringify(service.status())).not.toMatch(/claude-opus-4-7/)
  })

  it('tells the screens that show it, and says it could not be kept when the file cannot be written', async () => {
    run.configure({ models: RECORDED_MODELS })
    await service.connect()
    let told = 0
    service.onChange(() => { told += 1 })
    await service.choose({ model: 'opus' })
    expect(told).toBeGreaterThan(0)
    let broken = false
    const failing = make(false, { flag: (real) => ({ ...real, setChoice: (choice) => { if (broken) throw new Error('the disk is full'); real.setChoice(choice) } }) })
    failing.start()
    broken = true
    expect(await failing.choose({ model: 'sonnet' })).toEqual({ ok: false, reason: 'not-saved' })
    expect(failing.view().choice, 'nothing changed').toEqual({ model: 'opus' })
  })

  it('is kept in memory alone in a private session', async () => {
    const quiet = make(true)
    run.configure({ models: RECORDED_MODELS })
    await quiet.connect()
    await quiet.choose({ model: 'opus' })
    expect(quiet.view().choice).toEqual({ model: 'opus' })
    expect(existsSync(join(dir, 'claude-code-connection.json'))).toBe(false)
    await quiet.disconnect()
  })
})
