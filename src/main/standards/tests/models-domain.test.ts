import { describe, expect, it, vi } from 'vitest'
import { BROWSER_SCOPE } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { ChangeResult, IntegrationsService } from '../../integrations/integrations-service.js'
import { CLAUDE_ROW_ID } from '../claude-code/claude-code-service.js'
import type { CheckSummary, ClaudeCodeService, ClaudeCodeView } from '../claude-code/claude-code-service.js'
import { fallbackList } from '../claude-code/model-list.js'
import { CLAUDE_CODE_ID } from '../claude-code/limits.js'
import { rowIdOf } from '../model-providers/connection.js'
import type { ChoiceView, ChooseResult } from '../model-providers/model-choice.js'
import type { ConnectionView, ConnectResult, ModelService } from '../model-providers/model-service.js'
import { PLAN_WORDS } from '../model-providers/plan-words.js'
import { SIGN_IN_WORDS } from '../model-providers/plan-sign-in.js'
import { modelsDomain } from '../models-domain.js'
import type { ModelsDomainDeps, ModelsReply } from '../models-domain.js'
import type { ModelsList } from '../models-view.js'

const NOW = new Date(2026, 10, 6, 15, 30).getTime()
const A = 'model-0123456789ab'
const B = 'model-ba9876543210'
const C = 'model-00aa11bb22cc'
const KEY = 'sk-service-key-0123456789'

const row = (id: string, order: number, state: IntegrationEntry['state'] = 'on'): IntegrationEntry => ({ id, type: 'network-node', key: 'LLM_0_1', builtIn: true, name: id, scope: BROWSER_SCOPE, state, order, installedAt: NOW })
const connection = (id: string, over: Partial<ConnectionView> = {}): ConnectionView => ({ id, kind: 'anthropic', name: `Name ${id}`, billing: 'per-request', local: false, models: [], refreshedAt: NOW, state: 'connected', reason: '', ...over })

interface Rig {
  readonly domain: ReturnType<typeof modelsDomain>
  readonly models: { [K in keyof ModelService]: ModelService[K] extends (...args: infer P) => infer R ? ReturnType<typeof vi.fn<(...args: P) => R>> : ModelService[K] }
  readonly claude: { [K in keyof ClaudeCodeService]: ReturnType<typeof vi.fn> }
  readonly order: () => string[]
  readonly saved: boolean[]
  ask: (command: unknown) => Promise<unknown>
}

function rig (over: { rows?: IntegrationEntry[], connections?: ConnectionView[], noModels?: boolean, noClaude?: boolean, privateSession?: boolean, claudeConnected?: boolean } = {}): Rig {
  let rows = over.rows ?? [row(rowIdOf(A), 0), row(rowIdOf(B), 1), row(rowIdOf(C), 2)]
  const connections = over.connections ?? [connection(A), connection(B), connection(C)]
  const saved: boolean[] = []
  const models = {
    canSignIn: true,
    connections: vi.fn(() => connections),
    add: vi.fn(async (): Promise<unknown> => ({ ok: true, connection: connection(A) })),
    connectChatGpt: vi.fn(async (): Promise<ConnectResult> => ({ ok: true, connection: connection(A) })),
    signInAgain: vi.fn(async (): Promise<ConnectResult> => ({ ok: true, connection: connection(A) })),
    resume: vi.fn(),
    refresh: vi.fn(async () => true),
    remove: vi.fn(async () => true),
    usageSince: vi.fn(() => new Map([[A, { calls: 2, inputTokens: 10, outputTokens: 5 }]])),
    keysPersist: vi.fn(async () => true),
    choices: vi.fn(async (): Promise<ReadonlyMap<string, ChoiceView>> => new Map()),
    choose: vi.fn(async (): Promise<ChooseResult> => ({ ok: true }))
  }
  const check: CheckSummary = { ok: true, code: 'ok', words: 'Claude Code is ready.', pathKind: 'home-install', version: '2.1.296', plan: 'max', at: NOW }
  const view: ClaudeCodeView = { connected: over.claudeConnected === true, state: 'connected', reason: '', rowId: CLAUDE_ROW_ID, sessions: 0, lastCheck: undefined, modelList: fallbackList('not-asked'), choice: {} }
  const claude = {
    view: vi.fn(() => view),
    check: vi.fn(async () => check),
    connect: vi.fn(async (): Promise<unknown> => ({ ok: true, view })),
    disconnect: vi.fn(async () => undefined),
    resume: vi.fn(),
    usageSince: vi.fn(() => undefined),
    models: vi.fn(async () => view.modelList),
    detectAgain: vi.fn(async () => view.modelList),
    choose: vi.fn(async (): Promise<ChooseResult> => ({ ok: true }))
  }
  const integrations: Pick<IntegrationsService, 'entries' | 'change' | 'privateSession'> = {
    privateSession: over.privateSession === true,
    entries: () => rows,
    change: (edit): ChangeResult => {
      const result = edit(rows)
      if (!result.ok) return result
      rows = [...result.entries]
      saved.push(true)
      return { ok: true, entries: rows }
    }
  }
  let fallback = false
  const deps: ModelsDomainDeps = {
    models: () => over.noModels === true ? undefined : models as unknown as ModelService,
    claude: () => over.noClaude === true ? undefined : claude as unknown as ClaudeCodeService,
    integrations,
    fallback: { get: () => fallback, set: (on) => { fallback = on; return true } },
    now: () => NOW
  }
  const domain = modelsDomain(deps)
  return {
    domain,
    models: models as never,
    claude: claude as never,
    order: () => rows.filter((entry) => entry.key === 'LLM_0_1').sort((a, b) => a.order - b.order).map((entry) => entry.id.replace('builtin:', '')),
    saved,
    ask: async (command) => await domain.handle(command, {} as never)
  }
}

describe('who may ask', () => {
  it('serves the Settings page and no other', () => {
    expect(rig().domain.pages).toEqual(['settings'])
  })

  it('answers nothing to a command it does not know, and says so for one without a type', async () => {
    const r = rig()
    expect(await r.ask({ type: 'nothing' })).toBeUndefined()
    expect(await r.ask(null)).toBeUndefined()
    expect(await r.ask('list')).toBeUndefined()
  })

  it('says it is not available while the model service is not published, and lists nothing', async () => {
    const r = rig({ noModels: true })
    expect(await r.ask({ type: 'list' })).toBeUndefined()
    expect(await r.ask({ type: 'remove', id: A })).toMatchObject({ ok: false, reason: 'unavailable' })
  })
})

describe('listing', () => {
  it('lists the connections in the order of the registry, with today\'s calls', async () => {
    const r = rig({ rows: [row(rowIdOf(B), 0), row(rowIdOf(A), 1), row(rowIdOf(C), 2)] })
    const list = await r.ask({ type: 'list' }) as ModelsList
    expect(list.rows.map((each) => each.id)).toEqual([B, A, C])
    expect(list.rows[1]).toMatchObject({ calls: 2, inputTokens: 10, outputTokens: 5 })
    expect(r.models.usageSince).toHaveBeenCalledWith(new Date(2026, 10, 6).getTime())
  })

  it('tells the page what it can offer here, and whether a private window holds the connections', async () => {
    const list = await rig({ privateSession: true, noClaude: true }).ask({ type: 'list' }) as ModelsList
    expect(list).toMatchObject({ isPrivate: true, canSignIn: true, canClaude: false, claudeConnected: false, fallbackToPerRequest: false, keysPersist: true })
  })

  it('gives the plan\'s words as the service fixed them', async () => {
    expect(await rig().ask({ type: 'planWords' })).toBe(PLAN_WORDS)
  })
})

describe('connecting a key or a server', () => {
  it('hands a hosted service\'s key to the service and replies with nothing of it', async () => {
    const r = rig()
    const reply = await r.ask({ type: 'add', flow: 'key', kind: 'anthropic', name: 'Work', key: KEY })
    expect(reply).toEqual({ ok: true })
    expect(r.models.add).toHaveBeenCalledWith({ kind: 'anthropic', name: 'Work' }, KEY)
    expect(JSON.stringify(reply)).not.toContain(KEY)
  })

  it('refuses a hosted service at an address of the page\'s choosing', async () => {
    const r = rig()
    expect(await r.ask({ type: 'add', flow: 'key', kind: 'anthropic', name: 'Work', key: KEY, baseUrl: 'https://evil.example.test/v1' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(r.models.add).not.toHaveBeenCalled()
  })

  it('connects a server on this computer or a home network, and refuses a server anywhere else in words', async () => {
    const r = rig()
    for (const baseUrl of ['http://127.0.0.1:11434', 'http://localhost:1234/v1', 'http://192.168.1.20:11434/v1']) {
      expect(await r.ask({ type: 'add', flow: 'local', kind: 'ollama', name: 'Home', baseUrl })).toEqual({ ok: true })
    }
    expect(r.models.add).toHaveBeenCalledTimes(3)
    const refused = await r.ask({ type: 'add', flow: 'local', kind: 'openai-compatible', name: 'Far', baseUrl: 'https://api.example.test/v1' }) as ModelsReply
    expect(refused).toMatchObject({ ok: false, reason: 'not-local' })
    expect(refused.ok ? '' : refused.words).toMatch(/localhost, 127\.0\.0\.1/)
    expect(r.models.add).toHaveBeenCalledTimes(3)
  })

  it('refuses an address that is not an address', async () => {
    expect(await rig().ask({ type: 'add', flow: 'local', kind: 'ollama', name: 'Home', baseUrl: 'not an address' })).toMatchObject({ ok: false, reason: 'not-local' })
  })

  it('refuses a request whose fields are not what the form sends', async () => {
    const r = rig()
    const bad: unknown[] = [
      { type: 'add', flow: 'key', kind: 'ollama', name: 'Wrong flow', key: KEY },
      { type: 'add', flow: 'key', kind: 'chatgpt-plan', name: 'The plan', key: KEY },
      { type: 'add', flow: 'key', kind: 'anthropic', name: '', key: KEY },
      { type: 'add', flow: 'key', kind: 'anthropic', name: 'x'.repeat(81), key: KEY },
      { type: 'add', flow: 'key', kind: 'anthropic', name: 7, key: KEY },
      { type: 'add', flow: 'key', kind: 'anthropic', name: 'Work', key: 12 },
      { type: 'add', flow: 'key', kind: 'anthropic', name: 'Work', key: '' },
      { type: 'add', flow: 'key', kind: 'anthropic', name: 'Work', key: 'k'.repeat(20_000) },
      { type: 'add', flow: 'local', kind: 'ollama', name: 'Home', baseUrl: 'x'.repeat(3000) },
      { type: 'add', kind: 'anthropic', name: 'No flow' }
    ]
    for (const request of bad) expect(await r.ask(request)).toEqual({ ok: false, reason: 'invalid-request' })
    expect(r.models.add).not.toHaveBeenCalled()
  })

  it('says in words why the service did not keep a connection, and what it says of a key is never repeated', async () => {
    const r = rig()
    r.models.add.mockResolvedValueOnce({ ok: false, reason: 'bad-key', words: 'this is a sign-in token, not a key' })
    expect(await r.ask({ type: 'add', flow: 'key', kind: 'anthropic', name: 'Work', key: KEY })).toEqual({ ok: false, reason: 'bad-key', words: 'This is a sign-in token, not a key.' })
    r.models.add.mockResolvedValueOnce({ ok: false, reason: 'check-failed', failure: 'auth', words: 'the provider did not accept the sign-in or the key' })
    expect(await r.ask({ type: 'add', flow: 'key', kind: 'anthropic', name: 'Work', key: KEY })).toEqual({ ok: false, reason: 'check-failed', words: 'Orivon could not check it: the provider did not accept the sign-in or the key.' })
    r.models.add.mockResolvedValueOnce({ ok: false, reason: 'too-many' })
    expect(await r.ask({ type: 'add', flow: 'key', kind: 'anthropic', name: 'Work', key: KEY })).toMatchObject({ ok: false, reason: 'too-many', words: expect.stringMatching(/Remove one first/) })
    r.models.add.mockResolvedValueOnce({ ok: false, reason: 'surprise' } as never)
    expect(await r.ask({ type: 'add', flow: 'key', kind: 'anthropic', name: 'Work', key: KEY })).toMatchObject({ ok: false, reason: 'surprise', words: 'It did not work.' })
  })
})

describe('the ChatGPT plan', () => {
  it('connects it, and says in the service\'s fixed words how a sign-in that did not finish ended', async () => {
    const r = rig()
    expect(await r.ask({ type: 'connectChatGpt' })).toEqual({ ok: true })
    r.models.connectChatGpt.mockResolvedValueOnce({ ok: false, reason: 'sign-in', failure: 'cancelled' })
    expect(await r.ask({ type: 'connectChatGpt' })).toEqual({ ok: false, reason: 'sign-in', words: `The sign-in did not finish: ${SIGN_IN_WORDS.cancelled}. Close its tab if one is open, then try again.` })
    r.models.connectChatGpt.mockResolvedValueOnce({ ok: false, reason: 'already' })
    expect(await r.ask({ type: 'connectChatGpt' })).toMatchObject({ ok: false, reason: 'already' })
  })

  it('signs a plan in again by id and refuses an id that is not text', async () => {
    const r = rig()
    expect(await r.ask({ type: 'signInAgain', id: A })).toEqual({ ok: true })
    expect(r.models.signInAgain).toHaveBeenCalledWith(A)
    expect(await r.ask({ type: 'signInAgain', id: 4 })).toEqual({ ok: false, reason: 'invalid-request' })
  })
})

describe('checking, trying again and removing', () => {
  it('asks the service for its models again, and says in words when it could not', async () => {
    const r = rig()
    expect(await r.ask({ type: 'check', id: A })).toEqual({ ok: true })
    r.models.refresh.mockResolvedValueOnce(false)
    expect(await r.ask({ type: 'check', id: A })).toMatchObject({ ok: false, reason: 'check-failed' })
  })

  it('lets calls through again for the connection asked, or for the person\'s Claude Code', async () => {
    const r = rig()
    expect(await r.ask({ type: 'resume', id: A })).toEqual({ ok: true })
    expect(r.models.resume).toHaveBeenCalledWith(A)
    expect(await r.ask({ type: 'resume', id: CLAUDE_CODE_ID })).toEqual({ ok: true })
    expect(r.claude.resume).toHaveBeenCalledTimes(1)
    expect(r.models.resume).toHaveBeenCalledTimes(1)
  })

  it('removes a connection, and says when it is still listed because the disk refused', async () => {
    const r = rig()
    expect(await r.ask({ type: 'remove', id: A })).toEqual({ ok: true })
    expect(r.models.remove).toHaveBeenCalledWith(A)
    r.models.remove.mockResolvedValueOnce(false)
    expect(await r.ask({ type: 'remove', id: A })).toMatchObject({ ok: false, reason: 'not-removed', words: expect.stringMatching(/still listed/) })
  })

  it('disconnects the person\'s Claude Code through its own service, and checks it through the check of the program', async () => {
    const r = rig()
    expect(await r.ask({ type: 'remove', id: CLAUDE_CODE_ID })).toEqual({ ok: true })
    expect(r.claude.disconnect).toHaveBeenCalledTimes(1)
    expect(r.models.remove).not.toHaveBeenCalled()
    expect(await r.ask({ type: 'check', id: CLAUDE_CODE_ID })).toEqual({ ok: true })
    expect(r.claude.check).toHaveBeenCalledTimes(1)
    expect(r.models.refresh).not.toHaveBeenCalled()
  })

  it('refuses a request without an id', async () => {
    const r = rig()
    for (const type of ['check', 'resume', 'remove', 'signInAgain']) expect(await r.ask({ type })).toEqual({ ok: false, reason: 'invalid-request' })
  })
})

describe('the models a connection offers and what the person chose', () => {
  const choiceOf = (over: Partial<ChoiceView> = {}): ChoiceView => ({ models: [{ id: 'big', name: 'Big', description: '', effortLevels: ['low', 'high'] }], defaultModel: 'big', model: null, effort: null, modelListed: true, effortListed: true, ...over })

  it('lists each connection\'s models with the efforts they take, and what was chosen', async () => {
    const r = rig()
    r.models.choices.mockResolvedValue(new Map([[A, choiceOf({ model: 'big', effort: 'high' })]]))
    const list = await r.ask({ type: 'list' }) as ModelsList
    expect(list.rows.find((each) => each.id === A)).toMatchObject({ models: [{ id: 'big', name: 'Big', description: '', effortLevels: ['low', 'high'] }], choice: { model: 'big', effort: 'high', modelListed: true, effortListed: true, defaultModel: 'big' } })
    expect(list.rows.find((each) => each.id === B)).toMatchObject({ choice: { model: null, effort: null } })
  })

  it('makes the person\'s Claude Code detect its models when the page is opened, and does not wait for the program', async () => {
    const r = rig({ claudeConnected: true })
    r.claude.models.mockReturnValue(new Promise(() => undefined))
    await r.ask({ type: 'list' })
    expect(r.claude.models).toHaveBeenCalledTimes(1)
    const none = rig()
    await none.ask({ type: 'list' })
    expect(none.claude.models, 'nothing is asked of a program that is not connected').not.toHaveBeenCalled()
  })

  it('keeps the choice of a model and an effort for a connection, and for the person\'s Claude Code through its own service', async () => {
    const r = rig()
    expect(await r.ask({ type: 'choose', connectionId: A, model: 'big', effort: 'high' })).toEqual({ ok: true })
    expect(r.models.choose).toHaveBeenCalledWith(A, { model: 'big', effort: 'high' })
    expect(await r.ask({ type: 'choose', connectionId: CLAUDE_CODE_ID, effort: null })).toEqual({ ok: true })
    expect(r.claude.choose).toHaveBeenCalledWith({ effort: null })
    expect(r.models.choose).toHaveBeenCalledTimes(1)
    expect(await r.ask({ type: 'choose', connectionId: A, model: null })).toEqual({ ok: true })
    expect(r.models.choose).toHaveBeenLastCalledWith(A, { model: null })
  })

  it('says in words why a choice was not kept, and nothing of the service\'s own text', async () => {
    const r = rig()
    r.models.choose.mockResolvedValueOnce({ ok: false, reason: 'unknown-model' })
    expect(await r.ask({ type: 'choose', connectionId: A, model: 'gone' })).toEqual({ ok: false, reason: 'unknown-model', words: 'That model is not on the connection\'s list.' })
    r.models.choose.mockResolvedValueOnce({ ok: false, reason: 'no-effort' })
    expect(await r.ask({ type: 'choose', connectionId: A, effort: 'max' })).toMatchObject({ ok: false, reason: 'no-effort', words: expect.stringMatching(/takes no such effort/) })
    r.claude.choose.mockResolvedValueOnce({ ok: false, reason: 'unknown-connection' })
    expect(await r.ask({ type: 'choose', connectionId: CLAUDE_CODE_ID, model: 'opus' })).toMatchObject({ ok: false, reason: 'unknown-connection' })
    r.models.choose.mockResolvedValueOnce({ ok: false, reason: 'not-saved' })
    expect(await r.ask({ type: 'choose', connectionId: A, model: 'big' })).toMatchObject({ ok: false, reason: 'not-saved' })
  })

  it('refuses a request whose fields are not what the page sends, before any service is asked', async () => {
    const r = rig()
    const bad: unknown[] = [
      { type: 'choose' },
      { type: 'choose', connectionId: A },
      { type: 'choose', model: 'big' },
      { type: 'choose', connectionId: 7, model: 'big' },
      { type: 'choose', connectionId: A, model: '' },
      { type: 'choose', connectionId: A, model: 7 },
      { type: 'choose', connectionId: A, model: 'm'.repeat(129) },
      { type: 'choose', connectionId: A, effort: 'turbo' },
      { type: 'choose', connectionId: A, effort: 3 },
      { type: 'choose', connectionId: A, effort: 'HIGH' }
    ]
    for (const request of bad) expect(await r.ask(request), JSON.stringify(request)).toEqual({ ok: false, reason: 'invalid-request' })
    expect(r.models.choose).not.toHaveBeenCalled()
    expect(r.claude.choose).not.toHaveBeenCalled()
  })

  it('says it is not available for the person\'s Claude Code where there is no such service', async () => {
    expect(await rig({ noClaude: true }).ask({ type: 'choose', connectionId: CLAUDE_CODE_ID, model: 'opus' })).toMatchObject({ ok: false, reason: 'unavailable' })
    expect(await rig({ noClaude: true }).ask({ type: 'detectAgain' })).toMatchObject({ ok: false, reason: 'unavailable' })
  })

  it('asks the program for its models again, and says so when there is no connection to ask for', async () => {
    const connected = rig({ claudeConnected: true })
    expect(await connected.ask({ type: 'detectAgain' })).toEqual({ ok: true })
    expect(connected.claude.detectAgain).toHaveBeenCalledTimes(1)
    const apart = rig()
    expect(await apart.ask({ type: 'detectAgain' })).toMatchObject({ ok: false, reason: 'unknown-connection', words: 'That connection is no longer here.' })
    expect(apart.claude.detectAgain).not.toHaveBeenCalled()
  })
})

describe('moving a connection in the order', () => {
  it('moves it past the next connection, up or down, and keeps the rest as they were', async () => {
    const r = rig()
    expect(await r.ask({ type: 'move', id: C, direction: 'up' })).toEqual({ ok: true })
    expect(r.order()).toEqual([A, C, B])
    expect(await r.ask({ type: 'move', id: A, direction: 'down' })).toEqual({ ok: true })
    expect(r.order()).toEqual([C, A, B])
  })

  it('leaves the order alone for the first moved up and the last moved down', async () => {
    const r = rig()
    expect(await r.ask({ type: 'move', id: A, direction: 'up' })).toEqual({ ok: true })
    expect(await r.ask({ type: 'move', id: C, direction: 'down' })).toEqual({ ok: true })
    expect(r.order()).toEqual([A, B, C])
  })

  it('moves a connection past a row that is not one of the person\'s connections, so one step on the page is one place among theirs', async () => {
    const r = rig({ rows: [row(rowIdOf(A), 0), row('builtin:some-node', 1), row(rowIdOf(B), 2)] })
    expect(await r.ask({ type: 'move', id: B, direction: 'up' })).toEqual({ ok: true })
    expect(r.order()).toEqual([B, A, 'some-node'])
  })

  it('counts the person\'s Claude Code as one of the rows of the page', async () => {
    const r = rig({ rows: [row(rowIdOf(A), 0), row(CLAUDE_ROW_ID, 1), row(rowIdOf(B), 2)] })
    expect(await r.ask({ type: 'move', id: B, direction: 'up' })).toEqual({ ok: true })
    expect(r.order()).toEqual([A, B, CLAUDE_ROW_ID.replace('builtin:', '')])
    expect(await r.ask({ type: 'move', id: CLAUDE_CODE_ID, direction: 'up' })).toEqual({ ok: true })
    expect(r.order()).toEqual([A, CLAUDE_ROW_ID.replace('builtin:', ''), B])
  })

  it('refuses a connection that is gone, a direction that is not one, and an id that is not text', async () => {
    const r = rig()
    expect(await r.ask({ type: 'move', id: 'model-ffffffffffff', direction: 'up' })).toMatchObject({ ok: false, reason: 'unknown-entry' })
    expect(await r.ask({ type: 'move', id: A, direction: 'sideways' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await r.ask({ type: 'move', id: 3, direction: 'up' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(r.order()).toEqual([A, B, C])
  })
})

describe('the person\'s Claude Code', () => {
  it('checks it without connecting it and reports the version and the plan, in words that name no path and no account', async () => {
    const r = rig()
    const reply = await r.ask({ type: 'claudeCheck' })
    expect(reply).toEqual({ ok: true, check: { ok: true, code: 'ok', words: 'Claude Code is ready.', version: '2.1.296', plan: 'max' } })
    expect(Object.keys((reply as { check: object }).check).sort()).toEqual(['code', 'ok', 'plan', 'version', 'words'])
    expect(r.claude.connect).not.toHaveBeenCalled()
  })

  it('connects it when the checks pass, and says why when they do not', async () => {
    const r = rig()
    expect(await r.ask({ type: 'claudeConnect' })).toEqual({ ok: true })
    r.claude.connect.mockResolvedValueOnce({ ok: false, code: 'not-found', words: 'Claude Code was not found.' })
    expect(await r.ask({ type: 'claudeConnect' })).toEqual({ ok: false, reason: 'not-found', words: 'Claude Code was not found.' })
  })

  it('says it is not available where the browser does not offer it', async () => {
    const r = rig({ noClaude: true })
    for (const type of ['claudeCheck', 'claudeConnect']) expect(await r.ask({ type })).toMatchObject({ ok: false, reason: 'unavailable' })
    expect(await r.ask({ type: 'remove', id: CLAUDE_CODE_ID })).toMatchObject({ ok: false, reason: 'unavailable' })
  })
})

describe('who pays when a plan\'s limit is spent', () => {
  it('turns the fallback to a connection paid per request on and off, and refuses what is not a switch', async () => {
    const r = rig()
    expect(await r.ask({ type: 'setFallback', on: true })).toEqual({ ok: true })
    expect((await r.ask({ type: 'list' }) as ModelsList).fallbackToPerRequest).toBe(true)
    expect(await r.ask({ type: 'setFallback', on: false })).toEqual({ ok: true })
    expect((await r.ask({ type: 'list' }) as ModelsList).fallbackToPerRequest).toBe(false)
    expect(await r.ask({ type: 'setFallback', on: 'yes' })).toEqual({ ok: false, reason: 'invalid-request' })
  })
})
