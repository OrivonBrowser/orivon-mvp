// The person's model connections as one service: each is kept (description in the store, secret in the vault), answers `LLM_0_1` through a
// provider of its own, and stands as a row of the registry that the person orders like any other. Adding one does all of that or none of it;
// removing one takes all of it away, the secret first. Plain TypeScript: where providers, rows and the route come from is handed in.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../standard-router.js'
import { siteOutcomes, usageSince } from './call-ledger.js'
import type { CallLedger, CallUsage } from './call-ledger.js'
import { MAX_CONNECTIONS, MAX_NAME, addressFor, billingFor, isLocalConnection, rowIdOf } from './connection.js'
import type { ConnectionKind, ModelConnection } from './connection.js'
import type { ConnectionStore } from './connection-store.js'
import { CONNECTION_KINDS, KINDS, keyNeeded, keyProblem } from './connection-kinds.js'
import type { CredentialVault } from '../../keyring/credential-vault.js'
import { FAILURE_WORDS } from './failure-kinds.js'
import type { FailureKind } from './failure-kinds.js'
import { guardedFetch } from './guarded-fetch.js'
import type { Fetch } from './guarded-fetch.js'
import { changeChoice, choiceStatusOf, choiceView } from './model-choice.js'
import type { ChoiceChange, ChoiceOffer, ChoiceStatus, ChoiceView, ChooseResult } from './model-choice.js'
import type { ConnectionCondition, ConnectionState, ModelHealth } from './model-health.js'
import { listModels } from './model-lists.js'
import { createModelProvider, MODEL_CODE } from './model-provider.js'
import type { Billing, EffortLevel, ModelEntry } from './model-types.js'
import type { PiRunner } from './pi-bridge.js'
import { PLAN_ADDRESS, PLAN_KIND, PLAN_MODELS, PLAN_NAME } from './plan-connection.js'
import type { PlanFlow } from './plan-flow.js'
import type { PlanSessions } from './plan-sessions.js'
import type { SignInFailure } from './plan-sign-in.js'
import { createThinkingStore } from './thinking-store.js'
import type { ThinkingStore } from './thinking-store.js'

/** Where the service puts the providers and the rows it makes; the browser's wiring fills it. */
export interface ModelPlaces {
  addProvider (provider: CodeProvider): void
  removeProvider (id: string): void
  /** Makes the provider the one that answers for the row. Returns the removal. */
  bind (rowId: string, providerId: string): () => void
  seedRows (rows: readonly NewBuiltIn[]): void
  retireRows (ids: readonly string[]): void
}

export interface ModelServiceDeps {
  readonly store: ConnectionStore
  readonly vault: CredentialVault
  readonly ledger: CallLedger
  readonly health: ModelHealth
  readonly runner: PiRunner
  readonly places: ModelPlaces
  /** The `fetch` that reaches a connection's address (see `ModelProviderDeps.fetchFor`). */
  readonly fetchFor: (connection: ModelConnection) => Fetch
  readonly partiesOf: (context: ProviderContext) => ServedParties | undefined
  readonly now: () => number
  /** The thinking the connections' models signed, kept for the next call of a conversation: one store for all of them, a connection's part of it gone when the connection is. Made here when absent. */
  readonly thinking?: ThinkingStore
  /** The ChatGPT plan's sign-in. Absent where the browser has no tab to sign in on: a plan connection then cannot be made, and one kept cannot be asked. */
  readonly plan?: { readonly sessions: PlanSessions, readonly flow: PlanFlow }
}

/** What the person gives to make a connection. */
export interface ConnectionRequest {
  readonly kind: ConnectionKind
  /** The name the person sees. */
  readonly name: string
  /** The address of a server; a hosted service has its own and is refused another. */
  readonly baseUrl?: string
  /** Only these models of the service's list, when the person chose some. */
  readonly modelIds?: readonly string[]
}

/** How long a list of models is kept before the service is asked again, and how long after a list that failed. */
export const REFRESH_MS = 6 * 60 * 60 * 1000
export const RETRY_MS = 60 * 60 * 1000

/** A connection as a page of the browser may be told of it: no secret, and the state it is in. */
export interface ConnectionView {
  readonly id: string
  readonly kind: ConnectionKind
  readonly name: string
  readonly billing: Billing
  /** Whether it is a server of this computer or a home network. */
  readonly local: boolean
  readonly models: ReadonlyArray<Pick<ModelEntry, 'id' | 'name'>>
  /** When the service last listed the models (milliseconds since the epoch). */
  readonly refreshedAt: number
  readonly state: ConnectionState
  /** The failure kind behind a state that is not `connected`, or an empty string. */
  readonly reason: string
  /** When the run of failures behind a state that is not `connected` began (milliseconds since the epoch). */
  readonly since?: number
  /** For a usage limit: when the next call is let through. No time is read from the service, so this is when it is asked again, not when the limit lifts. */
  readonly retryAt?: number
}

/** What a bug report says of a connection: kinds, counts and fixed words, never a name, an address, a key or content. */
export interface ModelStatus {
  readonly kind: ConnectionKind
  readonly billing: Billing
  readonly local: boolean
  /** How many models the connection lists. */
  readonly models: number
  readonly state: ConnectionState
  readonly reason: string
  readonly calls: number
  /** The number of calls that ended each way. */
  readonly outcomes: Readonly<Record<string, number>>
  /** Of those, the calls that sites made, by how each ended: the one thing a report states of what sites ask, never which site. */
  readonly siteCalls: Readonly<Record<string, number>>
  readonly inputTokens: number
  readonly outputTokens: number
  readonly choice: ChoiceStatus
  /** For a connection spoken through the Messages route, where an effort may be chosen: the calls that reached the service, by the effort they were asked with (a level, or `none`), and those whose chosen effort was left out because the model that ran does not take it. */
  readonly efforts?: Readonly<Record<string, number>>
  readonly effortsDropped?: number
  /** For a connection that signs in: whether the sign-in holds tokens that may still be used. Absent for one that holds a key. */
  readonly signIn?: 'signed-in' | 'signed-out' | 'unknown'
  /** For a connection whose models may be given their own signed thinking back (the Messages route): what a call carried and what is kept. Absent for any other. */
  readonly thinking?: ThinkingStatus
}

/** The thinking a connection gives back, in counts: never a word of it, a signature, a hash or the key of a conversation. */
export interface ThinkingStatus {
  /** For each way a call of the connection ended: how many of those calls gave thinking back and the turns they gave in all, zero for both where none did. */
  readonly given: Readonly<Record<string, { readonly calls: number, readonly turns: number }>>
  /** What is kept for the connection now, in the bytes of the turns (`thinking-store.ts`). */
  readonly held: { readonly conversations: number, readonly turns: number, readonly bytes: number }
}

/** Why the row of a connection is not simply working, as the registry's health reads it. */
export type RowCondition = Pick<ConnectionCondition, 'state' | 'words' | 'since' | 'strikes'>

/**
 * Why a connection was not made. `bad-key` and `check-failed` carry the words the person is told: the first says why the key cannot be used, the second
 * is the failure kind of the service's answer to the check, with its fixed words.
 */
export type AddRefusal = 'invalid' | 'too-many' | 'no-key' | 'bad-key' | 'check-failed' | 'not-kept'

export type AddResult =
  | { readonly ok: true, readonly connection: ConnectionView }
  | { readonly ok: false, readonly reason: AddRefusal, readonly words?: string, readonly failure?: FailureKind }

/** Why connecting the ChatGPT plan did not give a connection. `sign-in` says in `failure` how the sign-in ended. */
export type ConnectRefusal = AddRefusal | 'unavailable' | 'already' | 'sign-in'

export type ConnectResult = { readonly ok: true, readonly connection: ConnectionView } | { readonly ok: false, readonly reason: ConnectRefusal, readonly failure?: SignInFailure }

export interface ModelService {
  /** Whether a plan can be signed in to here: false where the browser has no tab to sign in on. */
  readonly canSignIn: boolean
  /** Makes the provider and the row of every connection kept. Once, after the places exist. */
  start (): void
  connections (): readonly ConnectionView[]
  /**
   * Checks the service with its model list, and only if that works keeps the connection, the models it listed and the key. A hosted service needs a key;
   * a server of this computer does not. The ChatGPT plan has no key: it is connected by `connectChatGpt`.
   */
  add (input: ConnectionRequest, key: string | undefined): Promise<AddResult>
  /** Signs in with ChatGPT in a tab, and keeps the plan as a connection when the sign-in completes. One account is one connection. */
  connectChatGpt (): Promise<ConnectResult>
  /** Signs the plan connection in again, as the client the service issued, and only as the account it was: the old sign-in is replaced. */
  signInAgain (id: string): Promise<ConnectResult>
  /** Lets calls through a connection whose plan was spent before the next probe is due (the person asked to try again). */
  resume (id: string): void
  /** Asks the service for its models again. True when the list was kept; false when it could not be asked or answered otherwise (the old list stays). */
  refresh (id: string): Promise<boolean>
  /** Asks again for each connection whose list is older than `REFRESH_MS` and was not tried within `RETRY_MS`. One at a time. */
  refreshDue (): Promise<void>
  /** Removes the connection, its key, its row, its provider and its health and call record. False when it was not there, or when the key or the connection could not be removed from the disk (it is then still listed). */
  remove (id: string): Promise<boolean>
  /**
   * What the person may choose for each connection (the models it lists, each with the efforts it takes) and what they chose. Asked of the library's catalogue the
   * first time, so it is read at the moment of the question and never from a held view.
   */
  choices (): Promise<ReadonlyMap<string, ChoiceView>>
  /** Keeps the person's choice of model and effort for the connection, after checking it against what the connection lists now. A field left out stays; `null` returns it to the default. */
  choose (id: string, change: ChoiceChange): Promise<ChooseResult>
  /** The condition of the connection that stands behind the registry row `rowId`, or undefined when it works or the row is no connection's. */
  conditionOf (rowId: string): RowCondition | undefined
  /** One entry for each connection, for a bug report. */
  statuses (): readonly ModelStatus[]
  /** What each connection's calls from `since` on used, by connection id; a connection with none has no entry. */
  usageSince (since: number): ReadonlyMap<string, CallUsage>
  /** Whether a key outlives this run: a real keyring is behind the vault. */
  keysPersist (): Promise<boolean>
  /** Told whenever a call is recorded or the record is cut. Returns the removal. */
  onActivity (listener: () => void): () => void
  /** Forgets the calls that began from `from` to `to`: the span the person's history forgot (infinities for all of it). */
  forgetCalls (from: number, to: number): void
  /** Forgets the calls of the site at `origin`, and of the integrations it offers: the person cleared that site's data. */
  forgetCallsOf (origin: string): void
  /** Told whenever a connection is added or removed, or one is failed or answers again. Returns the removal. */
  onChange (listener: () => void): () => void
}

const NOTES: Readonly<Record<Billing, string>> = { subscription: 'paid by a plan', 'per-request': 'paid per request', none: 'on this computer' }

/** The row of the registry that stands for a connection. */
export function rowOf (connection: ModelConnection): NewBuiltIn {
  return { builtIn: true, id: rowIdOf(connection.id), type: 'network-node', key: MODEL_CODE, name: connection.name, provides: [MODEL_CODE], note: NOTES[connection.billing], installedAt: connection.addedAt }
}

export function createModelService (deps: ModelServiceDeps): ModelService {
  const { store, vault, ledger, health, runner, places } = deps
  const unbind = new Map<string, () => void>()
  const tried = new Map<string, number>()
  /** What each connection's calls were asked to work at, by level or `none`, and how many chosen efforts were left out. */
  const efforts = new Map<string, { readonly counts: Record<string, number>, dropped: number }>()
  const thinking = deps.thinking ?? createThinkingStore(deps.now)

  function attach (connections: readonly ModelConnection[]): void {
    for (const connection of connections) {
      if (unbind.has(connection.id)) continue
      places.addProvider(createModelProvider({ connection, models: () => store.get(connection.id)?.models ?? connection.models, choice: () => store.get(connection.id) ?? connection, onEffort: (ran, dropped) => countEffort(connection.id, ran, dropped), vault, ledger, health, runner, ...(deps.plan === undefined ? {} : { plan: deps.plan.sessions }), fetchFor: deps.fetchFor, partiesOf: deps.partiesOf, thinking, now: deps.now }))
      unbind.set(connection.id, places.bind(rowIdOf(connection.id), connection.id))
    }
    places.seedRows(connections.map(rowOf))
  }

  function countEffort (id: string, ran: EffortLevel | undefined, dropped: boolean): void {
    const held = efforts.get(id) ?? { counts: {}, dropped: 0 }
    held.counts[ran ?? 'none'] = (held.counts[ran ?? 'none'] ?? 0) + 1
    if (dropped) held.dropped += 1
    efforts.set(id, held)
  }

  /** What the connection's models offer of the choice: its models, each with the efforts the library's catalogue says it takes. The library is asked, so this is read at the moment of the question. */
  async function offersOf (connection: ModelConnection): Promise<(held: ModelConnection) => readonly ChoiceOffer[]> {
    const levels = await runner.effortLevels(connection.kind).catch(() => undefined)
    return (held) => held.models.map(({ id, name }) => ({ id, name, description: '', effortLevels: levels?.get(id) ?? [] }))
  }

  function detach (id: string): void {
    unbind.get(id)?.()
    unbind.delete(id)
    places.removeProvider(id)
    places.retireRows([rowIdOf(id)])
    runner.forget(id)
    thinking.forget(id)
    health.forget(id)
    ledger.forget(id)
    deps.plan?.sessions.forget(id)
    tried.delete(id)
    efforts.delete(id)
  }

  const planConnections = (): readonly ModelConnection[] => store.list().filter((connection) => connection.kind === PLAN_KIND)

  function stateOf (connection: ModelConnection): Pick<ConnectionView, 'state' | 'reason' | 'since' | 'retryAt'> {
    if (!isLocalConnection(connection) && !vault.has(connection.id)) return { state: 'needs-sign-in', reason: 'auth' }
    if (connection.kind === PLAN_KIND && deps.plan === undefined) return { state: 'needs-sign-in', reason: 'auth' }
    const condition = health.conditionOf(connection.id)
    if (condition === undefined) return { state: 'connected', reason: '' }
    return { state: condition.state, reason: condition.reason, since: condition.since, ...(condition.probeAt === undefined ? {} : { retryAt: condition.probeAt }) }
  }

  function viewOf (connection: ModelConnection): ConnectionView {
    return { id: connection.id, kind: connection.kind, name: connection.name, billing: connection.billing, local: isLocalConnection(connection), models: connection.models.map(({ id, name }) => ({ id, name })), refreshedAt: connection.refreshedAt, ...stateOf(connection) }
  }

  /** The service's model list, asked through the same guarded `fetch` a call to it would use. */
  async function listFor (connection: ModelConnection, key: string | undefined, only?: readonly string[]): Promise<Awaited<ReturnType<typeof listModels>>> {
    return await listModels({ kind: connection.kind, baseUrl: connection.baseUrl, key, guard: guardedFetch(deps.fetchFor(connection), connection.baseUrl), catalogue: await runner.catalogue(connection.kind), ...(only === undefined ? {} : { only }) })
  }

  async function refresh (id: string): Promise<boolean> {
    const connection = store.get(id)
    if (connection === undefined || connection.kind === PLAN_KIND) return false
    tried.set(id, deps.now())
    const key = await vault.get(id)
    if (key === undefined && !isLocalConnection(connection)) return false
    const outcome = await listFor(connection, key)
    // A key the service now refuses, or a balance it says is spent, is something to tell; a service that is only unreachable or busy is not.
    if (!outcome.ok) {
      if ((outcome.failure === 'auth' || outcome.failure === 'usage-limit') && store.get(id) !== undefined) health.failed(id, outcome.failure)
      return false
    }
    if (store.setModels(id, outcome.models) === undefined) return false
    // A list the service gave with this key shows the key is accepted and the service reached and answering; a spent plan, a model it does not serve or a request it refused it does not.
    const held = health.conditionOf(id)
    if (held !== undefined && (held.reason === 'auth' || held.reason === 'connection' || held.reason === 'timeout' || held.reason === 'rate-limit' || held.reason === 'local-address')) health.answered(id)
    return true
  }

  /** The connections that sign in, once their records are read: one whose sign-in is gone says so before it is first asked. */
  function warmPlans (): void {
    const sessions = deps.plan?.sessions
    const ids = planConnections().map((connection) => connection.id)
    if (sessions === undefined || ids.length === 0) return
    void sessions.warm(ids).then(() => { for (const id of ids) if (sessions.signInState(id) === 'signed-out' && health.stateOf(id) === 'connected') health.failed(id, 'auth') }, () => undefined)
  }

  /** Revokes a sign-in the service issued that no connection is going to keep. Best effort: the person may also disconnect it in their ChatGPT settings. */
  async function discard (tokens: { readonly clientId: string, readonly refresh: string }): Promise<void> {
    await deps.plan?.sessions.revokeTokens(tokens).catch(() => undefined)
  }

  /** A sign-in that completed, as the connection it is the sign-in of. */
  async function connectionFrom (signed: Extract<Awaited<ReturnType<PlanFlow['signIn']>>, { ok: true }>): Promise<ConnectResult> {
    const sessions = deps.plan?.sessions
    if (sessions === undefined) return { ok: false, reason: 'unavailable' }
    for (const existing of planConnections()) {
      if (await sessions.subjectOf(existing.id) === signed.tokens.subject) {
        await discard(signed.tokens)
        return { ok: false, reason: 'already' }
      }
    }
    const made = store.add({ kind: PLAN_KIND, name: PLAN_NAME, baseUrl: PLAN_ADDRESS, billing: 'subscription', models: PLAN_MODELS.map((model) => ({ ...model })) })
    if (!made.ok) {
      await discard(signed.tokens)
      return made
    }
    const { connection } = made
    if (!await sessions.keep(connection.id, signed.tokens)) {
      await vault.remove(connection.id).catch(() => undefined)
      store.remove(connection.id)
      sessions.forget(connection.id)
      await discard(signed.tokens)
      return { ok: false, reason: 'not-kept' }
    }
    attach([connection])
    return { ok: true, connection: viewOf(connection) }
  }

  return {
    canSignIn: deps.plan !== undefined,
    start: () => {
      attach(store.list())
      warmPlans()
    },
    async connectChatGpt () {
      if (deps.plan === undefined) return { ok: false, reason: 'unavailable' }
      if (store.list().length >= MAX_CONNECTIONS) return { ok: false, reason: 'too-many' }
      const signed = await deps.plan.flow.signIn()
      return signed.ok ? await connectionFrom(signed) : { ok: false, reason: 'sign-in', failure: signed.failure }
    },
    async signInAgain (id) {
      const connection = store.get(id)
      const plan = deps.plan
      if (connection?.kind !== PLAN_KIND || plan === undefined) return { ok: false, reason: 'invalid' }
      const clientId = await plan.sessions.clientIdOf(id)
      const signed = await plan.flow.signIn(clientId)
      if (!signed.ok) return { ok: false, reason: 'sign-in', failure: signed.failure }
      // Another account's sign-in never replaces this one's: the connection, its record of calls and its place in the order are the first account's.
      if (signed.tokens.subject !== await plan.sessions.subjectOf(id)) {
        await discard(signed.tokens)
        return { ok: false, reason: 'sign-in', failure: 'identity' }
      }
      if (!await plan.sessions.keep(id, signed.tokens)) return { ok: false, reason: 'not-kept' }
      health.forget(id)
      return { ok: true, connection: viewOf(connection) }
    },
    resume: (id) => { health.resume(id) },
    connections: () => store.list().map(viewOf),
    async add (input, key) {
      if (input.kind === PLAN_KIND) return { ok: false, reason: 'invalid' }
      if (!(CONNECTION_KINDS as readonly unknown[]).includes(input.kind) || typeof input.name !== 'string' || input.name.trim() === '' || input.name.length > MAX_NAME) return { ok: false, reason: 'invalid' }
      const address = addressFor(input.kind, input.baseUrl)
      if (!address.ok) return { ok: false, reason: 'invalid' }
      if (store.list().length >= MAX_CONNECTIONS) return { ok: false, reason: 'too-many' }
      const secret = key?.trim()
      if (keyNeeded(input.kind, address.local) && (secret === undefined || secret === '')) return { ok: false, reason: 'no-key' }
      const unusable = secret === undefined || secret === '' ? undefined : keyProblem(input.kind, secret)
      if (unusable !== undefined) return { ok: false, reason: 'bad-key', words: unusable }
      const candidate: ModelConnection = { id: 'model-000000000000', kind: input.kind, name: input.name, baseUrl: address.url, billing: billingFor(input.kind, address.local), models: [], addedAt: deps.now(), refreshedAt: deps.now() }
      const checked = await listFor(candidate, secret === '' ? undefined : secret, input.modelIds)
      if (!checked.ok) return { ok: false, reason: 'check-failed', failure: checked.failure, words: FAILURE_WORDS[checked.failure] }
      const made = store.add({ kind: candidate.kind, name: input.name, baseUrl: candidate.baseUrl, billing: candidate.billing, models: checked.models })
      if (!made.ok) return made
      const { connection } = made
      if (secret !== undefined && secret !== '') {
        let kept = false
        try {
          kept = await vault.put(connection.id, secret)
        } catch {
          kept = false
        }
        if (!kept) {
          await vault.remove(connection.id).catch(() => undefined)
          store.remove(connection.id)
          return { ok: false, reason: 'not-kept' }
        }
      }
      attach([connection])
      return { ok: true, connection: viewOf(connection) }
    },
    refresh,
    async refreshDue () {
      const now = deps.now()
      for (const connection of store.list()) {
        if (connection.kind !== PLAN_KIND && now - connection.refreshedAt >= REFRESH_MS && now - (tried.get(connection.id) ?? 0) >= RETRY_MS) await refresh(connection.id)
      }
    },
    async remove (id) {
      const connection = store.get(id)
      if (connection === undefined) return false
      // The refresh token is revoked at the service first, then deleted. A service that cannot be reached does not keep the connection listed.
      if (connection.kind === PLAN_KIND && deps.plan !== undefined && !await deps.plan.sessions.revoke(id)) console.error('[models] the sign-in of a removed ChatGPT plan could not be revoked at the service')
      try {
        await vault.remove(id)
      } catch {
        return false
      }
      try {
        store.remove(id)
      } catch {
        return false
      }
      detach(id)
      return true
    },
    async choices () {
      const choices = new Map<string, ChoiceView>()
      for (const connection of store.list()) {
        const offered = await offersOf(connection)
        const held = store.get(connection.id) ?? connection
        const offers = offered(held)
        choices.set(connection.id, choiceView(offers, offers[0]?.id ?? '', held))
      }
      return choices
    },
    async choose (id, change) {
      const connection = store.get(id)
      if (connection === undefined) return { ok: false, reason: 'unknown-connection' }
      const offered = await offersOf(connection)
      // The connection may have been removed, or its list asked again, while the library was read.
      const held = store.get(id)
      if (held === undefined) return { ok: false, reason: 'unknown-connection' }
      const offers = offered(held)
      const made = changeChoice(offers, offers[0]?.id ?? '', held, change)
      if (!made.ok) return made
      try {
        store.setChoice(id, made.choice)
      } catch {
        return { ok: false, reason: 'not-saved' }
      }
      return { ok: true }
    },
    conditionOf (rowId) {
      const connection = store.list().find((each) => rowIdOf(each.id) === rowId)
      if (connection === undefined) return undefined
      if (!isLocalConnection(connection) && !vault.has(connection.id)) return { state: 'needs-sign-in', words: FAILURE_WORDS.auth, since: connection.addedAt, strikes: 0 }
      return health.conditionOf(connection.id)
    },
    usageSince: (since) => usageSince(ledger.entries(), since),
    keysPersist: async () => await vault.persistent(),
    onActivity: (listener) => ledger.onChange(listener),
    forgetCalls: (from, to) => { ledger.forgetBetween(from, to) },
    forgetCallsOf: (origin) => { ledger.forgetSite(origin) },
    onChange: (listener) => {
      const stops = [store.onChange(listener), health.onChange(listener)]
      return () => { for (const stop of stops) stop() }
    },
    statuses: () => {
      const calls = ledger.entries()
      return store.list().map((connection) => {
        const mine = calls.filter((entry) => entry.provider === connection.id)
        const outcomes: Record<string, number> = {}
        for (const entry of mine) outcomes[entry.outcome] = (outcomes[entry.outcome] ?? 0) + 1
        const { state, reason } = stateOf(connection)
        const given: Record<string, { calls: number, turns: number }> = {}
        for (const outcome of Object.keys(outcomes)) given[outcome] = { calls: 0, turns: 0 }
        for (const entry of mine) {
          const gave = given[entry.outcome]
          if (gave !== undefined && entry.thinkingGiven !== undefined) { gave.calls += 1; gave.turns += entry.thinkingGiven }
        }
        return {
          kind: connection.kind,
          billing: connection.billing,
          local: isLocalConnection(connection),
          models: connection.models.length,
          state,
          reason,
          calls: mine.length,
          outcomes,
          siteCalls: siteOutcomes(mine),
          inputTokens: mine.reduce((sum, entry) => sum + entry.inputTokens, 0),
          outputTokens: mine.reduce((sum, entry) => sum + entry.outputTokens, 0),
          choice: choiceStatusOf(connection.models, connection),
          ...(KINDS[connection.kind].api === 'anthropic-messages' ? { efforts: { ...efforts.get(connection.id)?.counts }, effortsDropped: efforts.get(connection.id)?.dropped ?? 0 } : {}),
          ...(connection.kind === PLAN_KIND ? { signIn: deps.plan?.sessions.signInState(connection.id) ?? 'signed-out' } : {}),
          ...(KINDS[connection.kind].api === 'anthropic-messages' ? { thinking: { given, held: thinking.held(connection.id) } } : {})
        }
      })
    }
  }
}
