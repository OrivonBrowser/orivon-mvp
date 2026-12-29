// The acts on the person's connections: each asked by the package's page, checked against what is kept, and done whole or not at all. Adding one checks the service with its model list first;
// removing one takes the key with it.
import type { EngineCall, EngineModel, ModelEngine } from '../engine-port.js'
import type { ConnectionKind, EffortLevel, SignInState } from '../gui-wire.js'
import type { ConnectionStore } from './connection-store.js'
import { MAX_CONNECTIONS, MAX_NAME, PLAN_KIND, addressFor, billingFor, isLocalConnection, keyNeeded } from './connection.js'
import type { ModelConnection } from './connection.js'
import type { KeyStore } from './key-store.js'
import { changeChoice } from './model-choice.js'
import type { ChoiceChange, ChoiceRefusal } from './model-choice.js'
import type { ModelHealth } from './model-health.js'
import type { MoveRecord } from './move-notes.js'
import type { PlanPort } from './plan-port.js'
import type { Removals } from './removals.js'
import type { UsageRecord } from './usage-record.js'

/** How long a list of models is kept before the service is asked again, and how long after a list that failed. */
export const REFRESH_MS = 6 * 60 * 60 * 1000
export const RETRY_MS = 60 * 60 * 1000

export interface ServiceDeps {
  readonly engine: ModelEngine
  readonly store: ConnectionStore
  readonly keys: KeyStore
  readonly removals: Removals
  readonly health: ModelHealth
  readonly usage: UsageRecord
  readonly plan?: PlanPort
  readonly moved: MoveRecord
  readonly fetchFor: (connection: ModelConnection) => EngineCall['fetch']
  readonly now: () => number
  /** Told when how the sign-in stands changes. */
  readonly changed: () => void
}

export interface AddInput {
  readonly kind: ConnectionKind
  readonly name: string
  readonly baseUrl?: string
  readonly key?: string
  readonly modelIds?: readonly string[]
}

/** `reason` names the refusal; `words` are the person's sentence for it, when this side knows one the list of refusals does not. */
export type Outcome = { readonly ok: true } | { readonly ok: false, readonly reason: string, readonly words?: string }

const DONE: Outcome = { ok: true }
const no = (reason: string, words?: string): Outcome => ({ ok: false, reason, ...(words === undefined ? {} : { words }) })

export interface ModelService {
  add: (input: AddInput) => Promise<Outcome>
  change: (id: string, change: { readonly name?: string, readonly on?: boolean }) => Outcome
  remove: (id: string) => Promise<Outcome>
  order: (id: string, direction: 'up' | 'down') => Outcome
  choose: (id: string, change: ChoiceChange) => Promise<Outcome>
  check: (id: string) => Promise<Outcome>
  resume: (id: string) => Outcome
  setPaid: (on: boolean) => Outcome
  /** The person has read what the move of their earlier connections left to say. */
  movedSeen: () => Outcome
  /** Asks again for each list that is older than `REFRESH_MS` and was not tried within `RETRY_MS`, one at a time. */
  refreshDue: () => Promise<void>
  /** Starts the plan's sign-in; answers once its address is there to open, or the sign-in ended before it was. */
  signIn: (id: string | undefined) => Promise<Outcome>
  cancelSignIn: () => Outcome
  signInState: () => SignInState
  efforts: (kind: ConnectionKind) => Promise<ReadonlyMap<string, readonly EffortLevel[]>>
}

export function createModelService (deps: ServiceDeps): ModelService {
  const { engine, store, keys, health } = deps
  const tried = new Map<string, number>()
  let signIn: SignInState = { status: 'none' }
  let signingIn: AbortController | undefined

  const setSignIn = (next: SignInState): void => { signIn = next; deps.changed() }
  const efforts = async (kind: ConnectionKind): Promise<ReadonlyMap<string, readonly EffortLevel[]>> => await engine.effortLevels(kind).catch(() => new Map<string, readonly EffortLevel[]>())

  /** Deletes what is secret of a connection that stays listed: a failure is thrown, and the connection stays. */
  async function forgetSecrets (id: string): Promise<void> {
    keys.remove(id)
    await deps.plan?.forget(id)
  }
  /** What else is held of a connection that is gone. */
  function forgetUse (id: string): void {
    engine.forget(id)
    health.forget(id)
    deps.usage.forget(id)
    tried.delete(id)
  }
  /** A connection that never stood, its row already gone: a secret that cannot be deleted is kept by id, tried again at the next start, and said meanwhile. */
  async function forget (id: string): Promise<void> {
    forgetUse(id)
    await deps.removals.drop(id)
    if (deps.removals.count() > 0) deps.changed()
  }

  async function refresh (id: string): Promise<boolean> {
    const connection = store.get(id)
    if (connection === undefined || connection.kind === PLAN_KIND) return false
    tried.set(id, deps.now())
    const key = await keys.get(id)
    if (key === undefined && !isLocalConnection(connection)) return false
    const outcome = await engine.list({ kind: connection.kind, baseUrl: connection.baseUrl, key, fetch: deps.fetchFor(connection) })
    // A key the service now refuses, or a spent balance, is something to tell; a service that is only unreachable or busy is not.
    if (!outcome.ok) {
      if ((outcome.failure === 'auth' || outcome.failure === 'usage-limit') && store.get(id) !== undefined) health.failed(id, outcome.failure)
      return false
    }
    if (store.setModels(id, outcome.models) === undefined) return false
    // A list given with this key shows the key accepted and the service answering; a spent plan or a refused request it does not.
    const reason = health.conditionOf(id)?.reason
    if (reason === 'auth' || reason === 'connection' || reason === 'timeout' || reason === 'rate-limit' || reason === 'local-address') health.answered(id)
    return true
  }

  async function add (input: AddInput): Promise<Outcome> {
    const { kind } = input
    if (kind === PLAN_KIND || !Object.hasOwn(engine.kinds, kind) || input.name.trim() === '' || input.name.length > MAX_NAME) return no('invalid')
    const address = addressFor(engine.kinds, kind, input.baseUrl)
    // A hosted service is reached at its own address, and a server the person runs at one of this computer or a home network.
    if (!address.ok) return no('invalid')
    if (engine.kinds[kind].address === undefined && !address.local) return no('not-local')
    if (store.list().length >= MAX_CONNECTIONS) return no('too-many')
    const key = input.key?.trim() === '' ? undefined : input.key?.trim()
    if (key === undefined && keyNeeded(engine.kinds, kind, address.local)) return no('no-key')
    const unusable = key === undefined ? undefined : engine.keyProblem(kind, key)
    if (unusable !== undefined) return no('bad-key', unusable)
    const described = { kind, name: input.name, baseUrl: address.url, billing: billingFor(engine.kinds, kind, address.local) }
    const listed = await engine.list({ kind, baseUrl: address.url, key, fetch: deps.fetchFor({ ...described, id: 'model-000000000000', models: [], on: true, addedAt: deps.now(), refreshedAt: deps.now() }), ...(input.modelIds === undefined ? {} : { only: input.modelIds }) })
    if (!listed.ok) return no('check-failed', engine.failureWords[listed.failure])
    const made = store.add({ ...described, models: listed.models })
    if (!made.ok) return no(made.reason)
    if (key !== undefined && !await keys.put(made.connection.id, key)) {
      store.remove(made.connection.id)
      await forget(made.connection.id)
      return no('not-kept')
    }
    // The store's own change was told before the key was kept, so the state told then says the connection has none.
    deps.changed()
    return DONE
  }

  /** Whether a plan connection other than `except` holds the account. */
  async function connected (plan: PlanPort, subject: string, except?: string): Promise<boolean> {
    for (const existing of store.list()) {
      if (existing.kind === PLAN_KIND && existing.id !== except && await plan.subjectOf(existing.id) === subject) return true
    }
    return false
  }

  /** What a completed sign-in makes: the connection signed in again, or a new one. */
  async function signedIn (plan: PlanPort, id: string | undefined, tokens: Parameters<PlanPort['keep']>[1]): Promise<SignInState> {
    const discard = async (words: string): Promise<SignInState> => {
      await plan.revokeTokens(tokens).catch(() => undefined)
      return { status: 'failed', words }
    }
    if (id !== undefined) {
      // Another account's sign-in never replaces this one's: the connection, its usage and its place in the order are the first account's.
      // Where the stored record cannot be read the account is unknown: the sign-in is taken, unless another connection holds that account.
      const subject = await plan.subjectOf(id)
      if (subject !== undefined && tokens.subject !== subject) return await discard('that is another account than this connection\'s')
      if (subject === undefined && await connected(plan, tokens.subject, id)) return await discard('that account is already connected')
      if (!await plan.keep(id, tokens)) return await discard('the sign-in could not be kept on this computer')
      health.forget(id)
      return { status: 'done' }
    }
    if (await connected(plan, tokens.subject)) return await discard('that account is already connected')
    const made = store.add({ kind: PLAN_KIND, name: plan.name, baseUrl: plan.address, billing: 'subscription', models: plan.models })
    if (!made.ok) return await discard(made.reason === 'too-many' ? 'there are as many connections as are kept' : 'the connection could not be made')
    if (!await plan.keep(made.connection.id, tokens)) {
      store.remove(made.connection.id)
      await forget(made.connection.id)
      return await discard('the sign-in could not be kept on this computer')
    }
    return { status: 'done' }
  }

  async function startSignIn (id: string | undefined): Promise<Outcome> {
    const plan = deps.plan
    if (plan === undefined) return no('unavailable')
    if (id !== undefined && store.get(id)?.kind !== PLAN_KIND) return no('invalid')
    if (id === undefined && store.list().length >= MAX_CONNECTIONS) return no('too-many')
    if (signingIn !== undefined) return no('busy')
    const stop = new AbortController()
    signingIn = stop
    let shown: () => void = () => undefined
    const ready = new Promise<void>((resolve) => { shown = resolve })
    const finished = (async () => {
      const clientId = id === undefined ? undefined : await plan.clientIdOf(id)
      const signed = await plan.signIn(clientId, (url) => { setSignIn({ status: 'waiting', url }); shown() }, stop.signal)
      return signed.ok ? await signedIn(plan, id, signed.tokens) : { status: 'failed' as const, words: signed.words }
    })().catch((): SignInState => ({ status: 'failed', words: 'the sign-in did not finish' }))
    void finished.then((state) => {
      signingIn = undefined
      setSignIn(stop.signal.aborted ? { status: 'none' } : state)
    })
    await Promise.race([ready, finished])
    return DONE
  }

  return {
    add,
    change (id, change) {
      if (store.get(id) === undefined) return no('unknown-connection')
      return store.change(id, change) === undefined ? no('invalid') : DONE
    },
    async remove (id) {
      const connection = store.get(id)
      if (connection === undefined) return no('unknown-connection')
      // Revoked at the service first. A service that cannot be reached does not keep the connection listed.
      if (connection.kind === PLAN_KIND && deps.plan !== undefined && !await deps.plan.revoke(id)) console.warn('the sign-in of a removed ChatGPT plan could not be revoked at the service')
      // What is secret goes before the row: when it cannot be deleted the connection stays listed, so the person can try again and no key is left behind with no row.
      try {
        await forgetSecrets(id)
        store.remove(id)
      } catch {
        return no('not-removed')
      }
      forgetUse(id)
      return DONE
    },
    order: (id, direction) => store.move(id, direction) ? DONE : no('unknown-connection'),
    async choose (id, change) {
      const connection = store.get(id)
      if (connection === undefined) return no('unknown-connection')
      const levels = await efforts(connection.kind)
      // The connection may have been removed, or its list asked again, while the engine was asked.
      const held = store.get(id)
      if (held === undefined) return no('unknown-connection')
      const offers = held.models.map((model: EngineModel) => ({ id: model.id, effortLevels: levels.get(model.id) ?? [] }))
      const made = changeChoice(offers, offers[0]?.id ?? '', held, change)
      if (!made.ok) return no(made.reason satisfies ChoiceRefusal)
      store.setChoice(id, made.choice)
      return DONE
    },
    async check (id) {
      if (store.get(id) === undefined) return no('unknown-connection')
      return await refresh(id) ? DONE : no('check-failed')
    },
    resume (id) {
      if (store.get(id) === undefined) return no('unknown-connection')
      health.resume(id)
      return DONE
    },
    setPaid (on) {
      store.setPaid(on)
      return DONE
    },
    movedSeen () {
      deps.moved.seen()
      return DONE
    },
    async refreshDue () {
      const now = deps.now()
      for (const connection of store.list()) {
        if (connection.on && connection.kind !== PLAN_KIND && now - connection.refreshedAt >= REFRESH_MS && now - (tried.get(connection.id) ?? 0) >= RETRY_MS) await refresh(connection.id)
      }
    },
    signIn: startSignIn,
    cancelSignIn () {
      signingIn?.abort()
      return DONE
    },
    signInState: () => signIn,
    efforts
  }
}
