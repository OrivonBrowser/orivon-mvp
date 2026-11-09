// The person's Claude Code as one connection: connecting it checks the program and the login before anything is kept, keeps one flag and no
// credential, and makes the provider of `LLM_0_1` and the registry row that stand for it. Disconnecting ends every session first. Plain
// TypeScript: where providers and rows go, what is run and what is looked at on disk are handed in.
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { rowIdOf } from '../model-providers/connection.js'
import { siteOutcomes, usageSince } from '../model-providers/call-ledger.js'
import type { CallLedger, CallUsage } from '../model-providers/call-ledger.js'
import { failureError } from '../model-providers/failure-kinds.js'
import type { ConnectionState, ModelHealth } from '../model-providers/model-health.js'
import type { ModelPlaces, RowCondition } from '../model-providers/model-service.js'
import type { ServedParties, ProviderContext } from '../standard-router.js'
import { createClaudeProvider, MODEL_CODE } from './claude-provider.js'
import type { ConnectionFlag } from './connection-flag.js'
import { CLAUDE_CODE_ID, CLAUDE_MODELS } from './limits.js'
import type { Refusal } from './mcp-bridge.js'
import type { PreflightResult } from './preflight.js'
import type { PathKind, Program } from './program-finder.js'
import { createSessionManager } from './session-manager.js'
import type { SessionManager } from './session-manager.js'

/** What the last check of the program found, in words that name no path and no account. */
export interface CheckSummary {
  readonly ok: boolean
  /** A fixed word: `ok`, or the code of the refusal. */
  readonly code: string
  readonly words: string
  readonly pathKind: PathKind | ''
  readonly version: string
  /** `pro`, `max` or `ultra`, or an empty string when the login was not read. */
  readonly plan: string
  readonly at: number
}

export interface ClaudeCodeView {
  readonly connected: boolean
  readonly state: ConnectionState
  readonly reason: string
  /** When the run of failures behind a state that is not `connected` began (milliseconds since the epoch). */
  readonly since?: number
  /** For a usage limit: when the next call is let through; the program states no time at which the limit lifts. */
  readonly retryAt?: number
  readonly rowId: string
  readonly sessions: number
  readonly lastCheck: CheckSummary | undefined
}

/** What a bug report says: fixed words and counts, never a path, an account, a token or what was said. */
export interface ClaudeCodeStatus {
  readonly kind: 'claude-code'
  readonly billing: 'subscription'
  readonly local: true
  /** How many models the program offers. */
  readonly models: number
  readonly state: ConnectionState
  readonly reason: string
  readonly calls: number
  readonly outcomes: Readonly<Record<string, number>>
  /** Of those, the calls that sites made, by how each ended. */
  readonly siteCalls: Readonly<Record<string, number>>
  readonly inputTokens: number
  readonly outputTokens: number
  readonly program: {
    readonly pathKind: string
    readonly version: string
    readonly login: string
    readonly plan: string
    readonly sessions: number
    readonly bridgeRefused: Readonly<Record<string, number>>
    /** Sessions refused before or at their first event, by a fixed word: the code of a check that failed (`not-yours`, `writable-by-others`, `api-key-login`) or what the first event showed (`slash-commands-listed`). */
    readonly sessionsRefused: Readonly<Record<string, number>>
  }
}

export type ConnectResult = { readonly ok: true, readonly view: ClaudeCodeView } | { readonly ok: false, readonly code: string, readonly words: string }

export interface ClaudeCodeServiceDeps {
  readonly places: ModelPlaces
  readonly ledger: CallLedger
  readonly health: ModelHealth
  readonly flag: ConnectionFlag
  readonly partiesOf: (context: ProviderContext) => ServedParties | undefined
  readonly now: () => number
  /** Runs every check of the program and the login. */
  readonly check: () => Promise<PreflightResult>
  readonly env: () => Readonly<Record<string, string>>
  /** The folder the private folder of each session is made in. */
  readonly workDir: string
}

export interface ClaudeCodeService {
  /** Makes the provider and the row when the person connected before, and removes folders a crash left. Once, after the places exist. */
  start (): void
  view (): ClaudeCodeView
  /** Runs every check without changing the connection, except that a connected one reports the result in its health. */
  check (): Promise<CheckSummary>
  /** Checks, and only when everything passes keeps the connection. */
  connect (): Promise<ConnectResult>
  /** Ends every session, then removes the provider, the row and everything recorded. */
  disconnect (): Promise<void>
  conditionOf (rowId: string): RowCondition | undefined
  /** Lets calls through before the next probe is due, for a plan that is at its usage limit (the person asked to try again). */
  resume (): void
  /** What the calls from `since` on used; undefined when there are none. */
  usageSince (since: number): CallUsage | undefined
  status (): ClaudeCodeStatus | undefined
  onChange (listener: () => void): () => void
  sweep (): Promise<void>
  /** Ends every session and leaves the connection as it is: the browser is closing. */
  endAll (): Promise<void>
}

export const CLAUDE_ROW_ID = rowIdOf(CLAUDE_CODE_ID)

const rowOf = (at: number): NewBuiltIn => ({ builtIn: true, id: CLAUDE_ROW_ID, type: 'network-node', key: MODEL_CODE, name: 'Claude', provides: [MODEL_CODE], note: 'paid by your Claude plan', installedAt: at })

function summaryOf (result: PreflightResult, at: number): CheckSummary {
  const program = result.program
  return {
    ok: result.ok,
    code: result.ok ? 'ok' : result.code,
    words: result.ok ? '' : result.words,
    pathKind: program?.pathKind ?? '',
    version: program?.version ?? '',
    plan: result.ok ? result.plan : '',
    at
  }
}

export function createClaudeCodeService (deps: ClaudeCodeServiceDeps): ClaudeCodeService {
  const { places, ledger, health, flag } = deps
  const listeners = new Set<() => void>()
  const refused: Record<string, number> = {}
  const sessionsRefused: Record<string, number> = {}
  const countRefusedSession = (why: string): void => { sessionsRefused[why] = (sessionsRefused[why] ?? 0) + 1 }
  let lastCheck: CheckSummary | undefined
  let attached: { readonly unbind: () => void, readonly manager: SessionManager } | undefined

  const changed = (): void => { for (const listener of [...listeners]) listener() }
  health.onChange(changed)

  async function program (): Promise<Program> {
    const result = await deps.check()
    lastCheck = summaryOf(result, deps.now())
    changed()
    if (!result.ok) {
      countRefusedSession(result.code)
      throw failureError(result.kind)
    }
    return result.program
  }

  function attach (connectedAt: number): void {
    if (attached !== undefined) return
    const manager = createSessionManager({ program, env: deps.env, workDir: deps.workDir, now: deps.now, onRefused: (why: Refusal) => { refused[why] = (refused[why] ?? 0) + 1 }, onStartRefused: countRefusedSession })
    places.addProvider(createClaudeProvider({ manager, ledger, health, partiesOf: deps.partiesOf, now: deps.now }))
    attached = { unbind: places.bind(CLAUDE_ROW_ID, CLAUDE_CODE_ID), manager }
    places.seedRows([rowOf(connectedAt)])
  }

  function viewOf (): ClaudeCodeView {
    const condition = health.conditionOf(CLAUDE_CODE_ID)
    return {
      connected: attached !== undefined,
      state: condition?.state ?? 'connected',
      reason: condition?.reason ?? '',
      ...(condition === undefined ? {} : { since: condition.since }),
      ...(condition?.probeAt === undefined ? {} : { retryAt: condition.probeAt }),
      rowId: CLAUDE_ROW_ID,
      sessions: attached?.manager.open() ?? 0,
      lastCheck
    }
  }

  async function check (): Promise<CheckSummary> {
    const result = await deps.check()
    const summary = summaryOf(result, deps.now())
    lastCheck = summary
    if (attached !== undefined) {
      if (result.ok) health.answered(CLAUDE_CODE_ID)
      else health.failed(CLAUDE_CODE_ID, result.kind)
    }
    changed()
    return summary
  }

  return {
    start: () => {
      try {
        for (const entry of readdirSync(deps.workDir)) if (entry.startsWith('run-')) rmSync(join(deps.workDir, entry), { recursive: true, force: true })
      } catch {
        // No folder yet: nothing was left.
      }
      const at = flag.read()
      if (at !== undefined) attach(at)
    },
    view: viewOf,
    check,
    async connect () {
      if (attached !== undefined) return { ok: true, view: viewOf() }
      const summary = await check()
      if (!summary.ok) return { ok: false, code: summary.code, words: summary.words }
      const at = deps.now()
      flag.write(at)
      attach(at)
      changed()
      return { ok: true, view: viewOf() }
    },
    async disconnect () {
      const current = attached
      if (current === undefined) return
      attached = undefined
      await current.manager.endAll()
      current.unbind()
      places.removeProvider(CLAUDE_CODE_ID)
      places.retireRows([CLAUDE_ROW_ID])
      health.forget(CLAUDE_CODE_ID)
      ledger.forget(CLAUDE_CODE_ID)
      flag.clear()
      lastCheck = undefined
      for (const counts of [refused, sessionsRefused]) for (const why of Object.keys(counts)) delete counts[why]
      changed()
    },
    conditionOf: (rowId) => {
      const condition = rowId === CLAUDE_ROW_ID && attached !== undefined ? health.conditionOf(CLAUDE_CODE_ID) : undefined
      return condition === undefined ? undefined : { state: condition.state, words: condition.words, since: condition.since, strikes: condition.strikes }
    },
    resume: () => { if (attached !== undefined) health.resume(CLAUDE_CODE_ID) },
    usageSince: (since) => usageSince(ledger.entries(), since).get(CLAUDE_CODE_ID),
    status: () => {
      if (attached === undefined) return undefined
      const view = viewOf()
      const mine = ledger.entries().filter((entry) => entry.provider === CLAUDE_CODE_ID)
      const outcomes: Record<string, number> = {}
      for (const entry of mine) outcomes[entry.outcome] = (outcomes[entry.outcome] ?? 0) + 1
      return {
        kind: 'claude-code',
        billing: 'subscription',
        local: true,
        models: CLAUDE_MODELS.length,
        state: view.state,
        reason: view.reason,
        calls: mine.length,
        outcomes,
        siteCalls: siteOutcomes(mine),
        inputTokens: mine.reduce((sum, entry) => sum + entry.inputTokens, 0),
        outputTokens: mine.reduce((sum, entry) => sum + entry.outputTokens, 0),
        program: { pathKind: lastCheck?.pathKind ?? '', version: lastCheck?.version ?? '', login: lastCheck?.code ?? 'not-checked', plan: lastCheck?.plan ?? '', sessions: view.sessions, bridgeRefused: { ...refused }, sessionsRefused: { ...sessionsRefused } }
      }
    },
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    sweep: async () => { await attached?.manager.sweep() },
    endAll: async () => { await attached?.manager.endAll() }
  }
}
