import { describe, expect, it, vi } from 'vitest'
import { BROWSER_SCOPE } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { ChangeResult, IntegrationsService } from '../../integrations/integrations-service.js'
import { CLAUDE_ROW_ID } from '../claude-code/claude-code-service.js'
import type { CheckSummary, ClaudeCodeService, ClaudeCodeView } from '../claude-code/claude-code-service.js'
import { fallbackList } from '../claude-code/model-list.js'
import { CLAUDE_CODE_ID } from '../claude-code/limits.js'
import { rowIdOf } from '../model-providers/rows.js'
import type { ChooseResult } from '../model-providers/model-choice.js'
import { modelsDomain } from '../models-domain.js'
import type { ModelsDomainDeps, ModelsReply } from '../models-domain.js'
import type { ModelsList } from '../models-view.js'

const NOW = new Date(2026, 10, 6, 15, 30).getTime()
const A = 'model-0123456789ab'
const B = 'model-ba9876543210'
const C = 'model-00aa11bb22cc'
const row = (id: string, order: number, state: IntegrationEntry['state'] = 'on'): IntegrationEntry => ({ id, type: 'network-node', key: 'LLM_0_1', builtIn: true, name: id, scope: BROWSER_SCOPE, state, order, installedAt: NOW })
interface Rig {
  readonly domain: ReturnType<typeof modelsDomain>
  readonly claude: { [K in keyof ClaudeCodeService]: ReturnType<typeof vi.fn> }
  readonly order: () => string[]
  readonly saved: boolean[]
  ask: (command: unknown) => Promise<unknown>
}

function rig (over: { rows?: IntegrationEntry[], noClaude?: boolean, privateSession?: boolean, claudeConnected?: boolean } = {}): Rig {
  let rows = over.rows ?? [row(rowIdOf(A), 0), row(CLAUDE_ROW_ID, 1), row(rowIdOf(B), 2)]
  const saved: boolean[] = []
  const check: CheckSummary = { ok: true, code: 'ok', words: 'Claude Code is ready.', pathKind: 'home-install', version: '2.1.296', plan: 'max', at: NOW }
  const view: ClaudeCodeView = { connected: over.claudeConnected !== false, state: 'connected', reason: '', rowId: CLAUDE_ROW_ID, sessions: 0, lastCheck: undefined, modelList: fallbackList('not-asked'), choice: {} }
  const claude = {
    view: vi.fn(() => view),
    check: vi.fn(async () => check),
    connect: vi.fn(async (): Promise<unknown> => ({ ok: true, view })),
    disconnect: vi.fn(async () => undefined),
    resume: vi.fn(),
    usageSince: vi.fn(() => ({ calls: 2, inputTokens: 10, outputTokens: 5 })),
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
  const deps: ModelsDomainDeps = { claude: () => over.noClaude === true ? undefined : claude as unknown as ClaudeCodeService, integrations, now: () => NOW }
  const domain = modelsDomain(deps)
  return {
    domain,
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

  it('says it is not available while the service is not published, and lists nothing', async () => {
    const r = rig({ noClaude: true })
    expect(await r.ask({ type: 'list' })).toBeUndefined()
    expect(await r.ask({ type: 'remove', id: CLAUDE_CODE_ID })).toMatchObject({ ok: false, reason: 'unavailable' })
    expect(await r.ask({ type: 'claudeConnect' })).toMatchObject({ ok: false, reason: 'unavailable' })
  })
})

describe('listing', () => {
  it('lists Claude Code at its place in the order, with today\'s calls and whether a private window holds it', async () => {
    const r = rig({ privateSession: true })
    const list = await r.ask({ type: 'list' }) as ModelsList
    expect(list.rows.map((each) => each.id)).toEqual([CLAUDE_CODE_ID])
    expect(list.rows[0]).toMatchObject({ position: 2, calls: 2, inputTokens: 10, outputTokens: 5 })
    expect(list).toMatchObject({ isPrivate: true, claudeConnected: true, others: 2 })
    expect(r.claude.usageSince).toHaveBeenCalledWith(new Date(2026, 10, 6).getTime())
  })

  it('makes the program detect its models when the page is opened and it is connected, and does not wait for it', async () => {
    const connected = rig()
    connected.claude.models.mockReturnValue(new Promise(() => {}))
    expect(await connected.ask({ type: 'list' })).toBeDefined()
    expect(connected.claude.models).toHaveBeenCalledTimes(1)
    const apart = rig({ claudeConnected: false })
    await apart.ask({ type: 'list' })
    expect(apart.claude.models).not.toHaveBeenCalled()
  })
})

describe('checking, trying again and removing', () => {
  it('lets calls through again, checks through the check of the program and disconnects through its own service', async () => {
    const r = rig()
    expect(await r.ask({ type: 'resume', id: CLAUDE_CODE_ID })).toEqual({ ok: true })
    expect(await r.ask({ type: 'check', id: CLAUDE_CODE_ID })).toEqual({ ok: true })
    expect(await r.ask({ type: 'remove', id: CLAUDE_CODE_ID })).toEqual({ ok: true })
    expect([r.claude.resume.mock.calls.length, r.claude.check.mock.calls.length, r.claude.disconnect.mock.calls.length]).toEqual([1, 1, 1])
  })

  it('refuses a request without the id of Claude Code, before the service is asked', async () => {
    const r = rig()
    for (const type of ['resume', 'check', 'remove']) for (const id of [undefined, 7, A]) expect(await r.ask({ type, id })).toMatchObject({ ok: false, reason: 'invalid-request' })
    expect([r.claude.resume.mock.calls.length, r.claude.check.mock.calls.length, r.claude.disconnect.mock.calls.length]).toEqual([0, 0, 0])
  })
})

describe('what the person chose', () => {
  it('keeps the choice of a model and an effort through the service', async () => {
    const r = rig()
    expect(await r.ask({ type: 'choose', connectionId: CLAUDE_CODE_ID, model: 'opus', effort: 'high' })).toEqual({ ok: true })
    expect(await r.ask({ type: 'choose', connectionId: CLAUDE_CODE_ID, model: null })).toEqual({ ok: true })
    expect(r.claude.choose.mock.calls).toEqual([[{ model: 'opus', effort: 'high' }], [{ model: null }]])
  })

  it('says in words why a choice was not kept, and nothing of the service\'s own text', async () => {
    const r = rig()
    r.claude.choose.mockResolvedValue({ ok: false, reason: 'unknown-model' })
    expect(await r.ask({ type: 'choose', connectionId: CLAUDE_CODE_ID, model: 'gone' })).toEqual({ ok: false, reason: 'unknown-model', words: 'That model is not on the connection\'s list.' })
  })

  it('refuses a request whose fields are not what the page sends, before the service is asked', async () => {
    const r = rig()
    for (const bad of [{ connectionId: A, model: 'opus' }, { connectionId: CLAUDE_CODE_ID }, { connectionId: CLAUDE_CODE_ID, model: 'x'.repeat(129) }, { connectionId: CLAUDE_CODE_ID, model: 7 }, { connectionId: CLAUDE_CODE_ID, effort: 'huge' }]) {
      expect(await r.ask({ type: 'choose', ...bad }), JSON.stringify(bad)).toMatchObject({ ok: false, reason: 'invalid-request' })
    }
    expect(r.claude.choose).not.toHaveBeenCalled()
  })

  it('asks the program for its models again, and says so when there is no connection to ask for', async () => {
    const r = rig()
    expect(await r.ask({ type: 'detectAgain' })).toEqual({ ok: true })
    expect(r.claude.detectAgain).toHaveBeenCalledTimes(1)
    const apart = rig({ claudeConnected: false })
    expect(await apart.ask({ type: 'detectAgain' })).toMatchObject({ ok: false, reason: 'unknown-connection' })
    expect(apart.claude.detectAgain).not.toHaveBeenCalled()
  })
})

describe('moving Claude Code in the order', () => {
  it('moves it past the row next to it, up or down', async () => {
    const r = rig()
    expect(await r.ask({ type: 'move', id: CLAUDE_CODE_ID, direction: 'up' })).toEqual({ ok: true })
    expect(r.order()).toEqual([CLAUDE_CODE_ID, A, B].map((id) => id === CLAUDE_CODE_ID ? CLAUDE_ROW_ID.replace('builtin:', '') : id))
    expect(await r.ask({ type: 'move', id: CLAUDE_CODE_ID, direction: 'down' })).toEqual({ ok: true })
    expect(r.order()).toEqual([A, CLAUDE_ROW_ID.replace('builtin:', ''), B])
  })

  it('leaves the order alone at its ends', async () => {
    const first = rig({ rows: [row(CLAUDE_ROW_ID, 0), row(rowIdOf(A), 1)] })
    await first.ask({ type: 'move', id: CLAUDE_CODE_ID, direction: 'up' })
    expect(first.order()).toEqual([CLAUDE_ROW_ID.replace('builtin:', ''), A])
  })

  it('refuses a row that is gone, a direction that is not one, and another id', async () => {
    expect(await rig({ rows: [row(rowIdOf(A), 0)] }).ask({ type: 'move', id: CLAUDE_CODE_ID, direction: 'up' })).toMatchObject({ ok: false, reason: 'unknown-entry' })
    const r = rig()
    expect(await r.ask({ type: 'move', id: CLAUDE_CODE_ID, direction: 'sideways' })).toMatchObject({ ok: false, reason: 'invalid-request' })
    expect(await r.ask({ type: 'move', id: A, direction: 'up' })).toMatchObject({ ok: false, reason: 'invalid-request' })
    expect(r.saved).toEqual([])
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

