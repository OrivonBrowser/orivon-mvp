// The person's model connections as one service: each is kept (description in the store, secret in the vault), answers `LLM_0_1` through a
// provider of its own, and stands as a row of the registry that the person orders like any other. Adding one does all of that or none of it;
// removing one takes all of it away, the secret first. Plain TypeScript: where providers, rows and the route come from is handed in.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../standard-router.js'
import type { CallLedger } from './call-ledger.js'
import { checkBaseUrl, isLocalConnection, rowIdOf } from './connection.js'
import type { ConnectionKind, ModelConnection, NewConnection } from './connection.js'
import type { ConnectionStore } from './connection-store.js'
import type { CredentialVault } from './credential-vault.js'
import { FAILURE_WORDS } from './failure-kinds.js'
import type { Fetch } from './guarded-fetch.js'
import type { ConnectionCondition, ConnectionState, ModelHealth } from './model-health.js'
import { createModelProvider, MODEL_CODE } from './model-provider.js'
import type { Billing, ModelEntry } from './model-types.js'
import type { PiRunner } from './pi-bridge.js'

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
}

/** A connection as a page of the browser may be told of it: no secret, and the state it is in. */
export interface ConnectionView {
  readonly id: string
  readonly kind: ConnectionKind
  readonly name: string
  readonly billing: Billing
  /** Whether it is a server of this computer or a home network. */
  readonly local: boolean
  readonly models: ReadonlyArray<Pick<ModelEntry, 'id' | 'name'>>
  readonly state: ConnectionState
  /** The failure kind behind a state that is not `connected`, or an empty string. */
  readonly reason: string
}

/** What a bug report says of a connection: kinds, counts and fixed words, never a name, an address, a key or content. */
export interface ModelStatus {
  readonly kind: ConnectionKind
  readonly billing: Billing
  readonly local: boolean
  readonly state: ConnectionState
  readonly reason: string
  readonly calls: number
  /** The number of calls that ended each way. */
  readonly outcomes: Readonly<Record<string, number>>
  readonly inputTokens: number
  readonly outputTokens: number
}

/** Why the row of a connection is not simply working, as the registry's health reads it. */
export type RowCondition = Pick<ConnectionCondition, 'state' | 'words' | 'since' | 'strikes'>

export type AddRefusal = 'invalid' | 'too-many' | 'no-key' | 'not-kept'

export type AddResult = { readonly ok: true, readonly connection: ConnectionView } | { readonly ok: false, readonly reason: AddRefusal }

export interface ModelService {
  /** Makes the provider and the row of every connection kept. Once, after the places exist. */
  start (): void
  connections (): readonly ConnectionView[]
  /** Keeps a connection and its key. A hosted service needs a key; a server of this computer does not. */
  add (input: NewConnection, key: string | undefined): Promise<AddResult>
  /** Removes the connection, its key, its row, its provider and its health and call record. False when it was not there, or when the key or the connection could not be removed from the disk (it is then still listed). */
  remove (id: string): Promise<boolean>
  /** The condition of the connection that stands behind the registry row `rowId`, or undefined when it works or the row is no connection's. */
  conditionOf (rowId: string): RowCondition | undefined
  /** One entry for each connection, for a bug report. */
  statuses (): readonly ModelStatus[]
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

  function attach (connections: readonly ModelConnection[]): void {
    for (const connection of connections) {
      if (unbind.has(connection.id)) continue
      places.addProvider(createModelProvider({ connection, vault, ledger, health, runner, fetchFor: deps.fetchFor, partiesOf: deps.partiesOf, now: deps.now }))
      unbind.set(connection.id, places.bind(rowIdOf(connection.id), connection.id))
    }
    places.seedRows(connections.map(rowOf))
  }

  function detach (id: string): void {
    unbind.get(id)?.()
    unbind.delete(id)
    places.removeProvider(id)
    places.retireRows([rowIdOf(id)])
    runner.forget(id)
    health.forget(id)
    ledger.forget(id)
  }

  function stateOf (connection: ModelConnection): { readonly state: ConnectionState, readonly reason: string } {
    if (!isLocalConnection(connection) && !vault.has(connection.id)) return { state: 'needs-sign-in', reason: 'auth' }
    const condition = health.conditionOf(connection.id)
    return condition === undefined ? { state: 'connected', reason: '' } : { state: condition.state, reason: condition.reason }
  }

  function viewOf (connection: ModelConnection): ConnectionView {
    return { id: connection.id, kind: connection.kind, name: connection.name, billing: connection.billing, local: isLocalConnection(connection), models: connection.models.map(({ id, name }) => ({ id, name })), ...stateOf(connection) }
  }

  return {
    start: () => { attach(store.list()) },
    connections: () => store.list().map(viewOf),
    async add (input, key) {
      const address = checkBaseUrl(input.baseUrl)
      if (!address.ok) return { ok: false, reason: 'invalid' }
      if (!address.local && (key === undefined || key === '')) return { ok: false, reason: 'no-key' }
      const made = store.add(input)
      if (!made.ok) return made
      const { connection } = made
      if (key !== undefined && key !== '') {
        let kept = false
        try {
          kept = await vault.put(connection.id, key)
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
    async remove (id) {
      if (store.get(id) === undefined) return false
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
    conditionOf (rowId) {
      const connection = store.list().find((each) => rowIdOf(each.id) === rowId)
      if (connection === undefined) return undefined
      if (!isLocalConnection(connection) && !vault.has(connection.id)) return { state: 'needs-sign-in', words: FAILURE_WORDS.auth, since: connection.addedAt, strikes: 0 }
      return health.conditionOf(connection.id)
    },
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
        return {
          kind: connection.kind,
          billing: connection.billing,
          local: isLocalConnection(connection),
          ...stateOf(connection),
          calls: mine.length,
          outcomes,
          inputTokens: mine.reduce((sum, entry) => sum + entry.inputTokens, 0),
          outputTokens: mine.reduce((sum, entry) => sum + entry.outputTokens, 0)
        }
      })
    }
  }
}
