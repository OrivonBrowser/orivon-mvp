// The person's Claude Code as one connection: connecting it checks the program and the login before anything is kept, keeps one flag and no
// credential, and makes the provider of `LLM_0_1` and the registry row that stand for it. Disconnecting ends every session first. Plain
// TypeScript: where providers and rows go, what is run and what is looked at on disk are handed in.
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { rowIdOf } from '../model-providers/connection.js'
import { siteOutcomes, usageSince } from '../model-providers/call-ledger.js'
import type { CallLedger, CallUsage } from '../model-providers/call-ledger.js'
import { failureError } from '../model-providers/failure-kinds.js'
import { changeChoice, choiceStatusOf } from '../model-providers/model-choice.js'
import type { ChoiceChange, ChoiceStatus, ChooseResult, StoredChoice } from '../model-providers/model-choice.js'
import type { ConnectionState, ModelHealth } from '../model-providers/model-health.js'
import type { Catalogue } from '../model-providers/model-lists.js'
import type { ModelPlaces, RowCondition } from '../model-providers/model-service.js'
import type { ServedParties, ProviderContext } from '../standard-router.js'
import { createClaudeProvider, MODEL_CODE } from './claude-provider.js'
import type { ConnectionFlag } from './connection-flag.js'
import { askForModels } from './detect-models.js'
import type { Detection } from './detect-models.js'
import { CLAUDE_CODE_ID } from './limits.js'
import type { Refusal } from './mcp-bridge.js'
import { createModelDetector, fallbackList } from './model-list.js'
import type { ClaudeModelList } from './model-list.js'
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
  /** The program's models as last found (or the fallback list before any was), with the id a call that names none runs with. The Models page and the screens that choose a model read it. */
  readonly modelList: ClaudeModelList
  /** The model and the effort the person chose: a call that names no model runs the model while the list still holds it. */
  readonly choice: StoredChoice
}

/** What a bug report says: fixed words and counts, never a path, an account, a token or what was said. */
export interface ClaudeCodeStatus {
  readonly kind: 'claude-code'
  readonly billing: 'subscription'
  readonly local: true
  /** How many models the connection lists now, detected or the fallback list. */
  readonly models: number
  readonly state: ConnectionState
  readonly reason: string
  readonly calls: number
  readonly outcomes: Readonly<Record<string, number>>
  /** Of those, the calls that sites made, by how each ended. */
  readonly siteCalls: Readonly<Record<string, number>>
  readonly inputTokens: number
  readonly outputTokens: number
  /** What the person chose, in fixed words and never the id of a model. */
  readonly choice: ChoiceStatus
  readonly program: {
    readonly pathKind: string
    readonly version: string
    readonly login: string
    readonly plan: string
    readonly sessions: number
    readonly bridgeRefused: Readonly<Record<string, number>>
    /** Sessions refused before or at their first event, by a fixed word: the code of a check that failed (`not-yours`, `writable-by-others`, `api-key-login`) or what the first event showed (`slash-commands-listed`). */
    readonly sessionsRefused: Readonly<Record<string, number>>
    /** Where the models come from: `detected` (the program listed them), `fallback` (it did not: `modelsFallback` says why) or `not-asked` (nothing has asked it yet). */
    readonly modelsFrom: string
    /** For a fallback, why: a fixed word (`timeout`, `no-answer`, `too-large`, `refused`, `unreadable`, `no-models`, `not-started`, `no-program`). Empty otherwise. */
    readonly modelsFallback: string
    /** The id a call that names no model and has none chosen runs with when the program listed its models; for the fallback list the word `fallback` (or `not-asked`), since the fallback list is this build's own and its first model is fixed. */
    readonly defaultModel: string
    /** Calls that reached a program, by the effort they were started with: a level, or `none` when none was passed. */
    readonly efforts: Readonly<Record<string, number>>
    /** Calls whose chosen effort was left out because the model they ran does not list it. */
    readonly effortsDropped: number
    /** Answers that went on past a quiet of the program's (a long thought, a long tool call) because usage items were sent in it: without them each would have ended `timeout`. */
    readonly answersKeptAlive: number
    /** Retries of a request the program reported making by itself (an overloaded service, a rate limit), and the same by the word it gave for why (a fixed list, `cli-events.ts`). */
    readonly apiRetries: number
    readonly apiRetriesBy: Readonly<Record<string, number>>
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
  /** The library's limits for the models of the Anthropic service, to bound the models the program lists; without it, or when it cannot be read, each gets the fallback list's figures. */
  readonly catalogue?: () => Promise<Catalogue>
}

export interface ClaudeCodeService {
  /** Makes the provider and the row when the person connected before, and removes folders a crash left. Once, after the places exist. */
  start (): void
  view (): ClaudeCodeView
  /** Runs every check without changing the connection, except that a connected one reports the result in its health. */
  check (): Promise<CheckSummary>
  /**
   * The program's models: asked once for each program path and version, then held, and the fallback list (with the reason) when the program gave none or cannot be
   * found. A failed answer is held for a few minutes.
   */
  models (): Promise<ClaudeModelList>
  /** Drops what is held and asks the program again: the person's "Detect again". */
  detectAgain (): Promise<ClaudeModelList>
  /**
   * Keeps the person's choice of model and effort, after checking it against the models the program lists now (it is asked first when nothing is held). A field left out
   * stays; `null` returns it to the default. Refused when the connection is not made.
   */
  choose (change: ChoiceChange): Promise<ChooseResult>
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
  const efforts: Record<string, number> = {}
  let effortsDropped = 0
  let answersKeptAlive = 0
  let apiRetries = 0
  const apiRetriesBy: Record<string, number> = {}
  /** What the person chose for the connection: read for each call, kept in the flag's file. */
  let choice: StoredChoice = {}
  let lastCheck: CheckSummary | undefined
  /** The program the last check found, so that listing the models does not run every check again. */
  let lastProgram: Program | undefined
  let attached: { readonly unbind: () => void, readonly manager: SessionManager } | undefined

  const changed = (): void => { for (const listener of [...listeners]) listener() }
  health.onChange(changed)

  /** Asks the program in a private folder of its own, which is removed again. */
  async function ask (program: Program): Promise<Detection> {
    mkdirSync(deps.workDir, { recursive: true, mode: 0o700 })
    const dir = mkdtempSync(join(deps.workDir, 'run-'))
    try {
      return await askForModels(program, { env: deps.env(), cwd: dir })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  const detector = createModelDetector({
    ask,
    catalogue: async () => await deps.catalogue?.(),
    now: deps.now
  })

  async function program (): Promise<Program> {
    const result = await deps.check()
    lastCheck = summaryOf(result, deps.now())
    changed()
    if (!result.ok) {
      countRefusedSession(result.code)
      throw failureError(result.kind)
    }
    lastProgram = result.program
    return result.program
  }

  /** The program's models. A program that cannot be found or judged is not asked, and the fallback list stands in for it for this listing only. */
  async function models (): Promise<ClaudeModelList> {
    let found = lastProgram
    if (found === undefined) {
      const result = await deps.check().catch(() => undefined)
      if (result?.ok !== true) return fallbackList('no-program')
      found = result.program
      lastProgram = found
    }
    const before = detector.held()
    const list = await detector.list(found).catch(() => fallbackList('no-program'))
    if (list !== before) changed()
    return list
  }

  function attach (connectedAt: number): void {
    if (attached !== undefined) return
    const manager = createSessionManager({ program, env: deps.env, workDir: deps.workDir, now: deps.now, onRefused: (why: Refusal) => { refused[why] = (refused[why] ?? 0) + 1 }, onStartRefused: countRefusedSession })
    places.addProvider(createClaudeProvider({
      manager,
      ledger,
      health,
      partiesOf: deps.partiesOf,
      now: deps.now,
      models,
      heldModels: detector.held,
      model: () => choice.model,
      effort: () => choice.effort,
      onEffort: (ran, dropped) => {
        efforts[ran ?? 'none'] = (efforts[ran ?? 'none'] ?? 0) + 1
        if (dropped) effortsDropped += 1
      },
      onKeptAlive: () => { answersKeptAlive += 1 },
      onApiRetry: (why) => {
        apiRetries += 1
        apiRetriesBy[why] = (apiRetriesBy[why] ?? 0) + 1
      }
    }))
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
      lastCheck,
      modelList: detector.held(),
      choice
    }
  }

  async function check (): Promise<CheckSummary> {
    const result = await deps.check()
    const summary = summaryOf(result, deps.now())
    lastCheck = summary
    if (result.ok) lastProgram = result.program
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
      if (at !== undefined) {
        choice = flag.choice()
        attach(at)
      }
    },
    view: viewOf,
    check,
    models,
    detectAgain: async () => {
      detector.forget()
      return await models()
    },
    async choose (change) {
      if (attached === undefined) return { ok: false, reason: 'unknown-connection' }
      const list = await models()
      // The connection may have been disconnected while the program was asked.
      if (attached === undefined) return { ok: false, reason: 'unknown-connection' }
      const made = changeChoice(list.models.map((model) => ({ id: model.entry.id, effortLevels: model.effortLevels })), list.defaultId, choice, change)
      if (!made.ok) return made
      try {
        flag.setChoice(made.choice)
      } catch {
        return { ok: false, reason: 'not-saved' }
      }
      choice = made.choice
      changed()
      return { ok: true }
    },
    async connect () {
      if (attached !== undefined) return { ok: true, view: viewOf() }
      const summary = await check()
      if (!summary.ok) return { ok: false, code: summary.code, words: summary.words }
      const at = deps.now()
      flag.write(at)
      choice = {}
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
      choice = {}
      lastCheck = undefined
      lastProgram = undefined
      detector.reset()
      effortsDropped = 0
      answersKeptAlive = 0
      apiRetries = 0
      for (const counts of [refused, sessionsRefused, efforts, apiRetriesBy]) for (const why of Object.keys(counts)) delete counts[why]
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
      const list = view.modelList
      const mine = ledger.entries().filter((entry) => entry.provider === CLAUDE_CODE_ID)
      const outcomes: Record<string, number> = {}
      for (const entry of mine) outcomes[entry.outcome] = (outcomes[entry.outcome] ?? 0) + 1
      return {
        kind: 'claude-code',
        billing: 'subscription',
        local: true,
        models: list.models.length,
        state: view.state,
        reason: view.reason,
        calls: mine.length,
        outcomes,
        siteCalls: siteOutcomes(mine),
        inputTokens: mine.reduce((sum, entry) => sum + entry.inputTokens, 0),
        outputTokens: mine.reduce((sum, entry) => sum + entry.outputTokens, 0),
        choice: choiceStatusOf(list.models.map((model) => model.entry), choice),
        program: { pathKind: lastCheck?.pathKind ?? '', version: lastCheck?.version ?? '', login: lastCheck?.code ?? 'not-checked', plan: lastCheck?.plan ?? '', sessions: view.sessions, bridgeRefused: { ...refused }, sessionsRefused: { ...sessionsRefused }, modelsFrom: list.source, modelsFallback: list.why, defaultModel: list.source === 'detected' ? list.defaultId : list.source, efforts: { ...efforts }, effortsDropped, answersKeptAlive, apiRetries, apiRetriesBy: { ...apiRetriesBy } }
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
