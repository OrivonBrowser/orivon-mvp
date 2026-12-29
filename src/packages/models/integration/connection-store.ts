// The person's connections, in the order they are asked, and the paid switch. The stored text holds descriptions only: a secret is in the key store, under the same id.
import { MAX_CONNECTIONS, connectionOf, modelsOf, newConnectionId } from './connection.js'
import type { Kinds, ModelConnection, NewConnection } from './connection.js'
import type { StoredChoice } from './model-choice.js'
import type { EngineModel } from '../engine-port.js'
import type { KeptText } from './storage.js'

export const CONNECTIONS_VERSION = 1
/** The names the list and the paid switch are kept under. */
export const CONNECTIONS_NAME = 'connections'
export const PAID_NAME = 'paid'

export interface ConnectionStore {
  list: () => readonly ModelConnection[]
  get: (id: string) => ModelConnection | undefined
  /** Keeps a new connection, last in the order. Refused when the description is wrong or the person has as many as are kept. */
  add: (input: NewConnection) => { readonly ok: true, readonly connection: ModelConnection } | { readonly ok: false, readonly reason: 'too-many' | 'invalid' }
  /** Keeps the models the service listed now, and when. Undefined when there is no such connection or the list is not one. */
  setModels: (id: string, models: readonly EngineModel[]) => ModelConnection | undefined
  /** Replaces the choice held (a field left out is the default again). */
  setChoice: (id: string, choice: StoredChoice) => ModelConnection | undefined
  change: (id: string, change: { readonly name?: string, readonly on?: boolean }) => ModelConnection | undefined
  /** Moves a connection one place; at an end it stays. False when there is none. */
  move: (id: string, direction: 'up' | 'down') => boolean
  remove: (id: string) => boolean
  /** Whether a call a plan could not answer may go to a connection paid per request. */
  paid: () => boolean
  setPaid: (on: boolean) => void
  onChange: (listener: () => void) => () => void
}

export function createConnectionStore ({ kinds, kept, now }: { readonly kinds: Kinds, readonly kept: KeptText, readonly now: () => number }): ConnectionStore {
  function readAll (): ModelConnection[] {
    try {
      const parsed = JSON.parse(kept.get(CONNECTIONS_NAME) ?? 'null') as { version?: unknown, connections?: unknown } | null
      if (parsed?.version !== CONNECTIONS_VERSION || !Array.isArray(parsed.connections)) return []
      const seen = new Set<string>()
      return parsed.connections.map((entry) => connectionOf(kinds, entry)).filter((connection): connection is ModelConnection => {
        if (connection === undefined || seen.has(connection.id)) return false
        seen.add(connection.id)
        return true
      }).slice(0, MAX_CONNECTIONS)
    } catch {
      return []
    }
  }

  let connections = readAll()
  const listeners = new Set<() => void>()
  const changed = (): void => { for (const listener of [...listeners]) listener() }
  /** Writes first: a list that could not be written is not the list. */
  function save (next: ModelConnection[]): void {
    kept.set(CONNECTIONS_NAME, JSON.stringify({ version: CONNECTIONS_VERSION, connections: next }))
    connections = next
    changed()
  }
  function replace (id: string, make: (held: ModelConnection) => ModelConnection | undefined): ModelConnection | undefined {
    const held = connections.find((connection) => connection.id === id)
    const next = held === undefined ? undefined : make(held)
    if (next === undefined) return undefined
    save(connections.map((connection) => connection === held ? next : connection))
    return next
  }

  return {
    list: () => connections,
    get: (id) => connections.find((connection) => connection.id === id),
    add (input) {
      if (connections.length >= MAX_CONNECTIONS) return { ok: false, reason: 'too-many' }
      const made = connectionOf(kinds, { ...input, id: newConnectionId(), addedAt: now() })
      if (made === undefined) return { ok: false, reason: 'invalid' }
      save([...connections, made])
      return { ok: true, connection: made }
    },
    setModels: (id, models) => replace(id, (held) => {
      const list = modelsOf(models)
      return list === undefined ? undefined : { ...held, models: list, refreshedAt: now() }
    }),
    setChoice: (id, choice) => replace(id, ({ model: _model, effort: _effort, ...rest }) => ({ ...rest, ...(choice.model === undefined ? {} : { model: choice.model }), ...(choice.effort === undefined ? {} : { effort: choice.effort }) })),
    change: (id, change) => replace(id, (held) => connectionOf(kinds, { ...held, ...(change.name === undefined ? {} : { name: change.name }), ...(change.on === undefined ? {} : { on: change.on }) })),
    move (id, direction) {
      const at = connections.findIndex((connection) => connection.id === id)
      if (at < 0) return false
      const to = at + (direction === 'up' ? -1 : 1)
      if (to >= 0 && to < connections.length) {
        const next = [...connections]
        next.splice(to, 0, ...next.splice(at, 1))
        save(next)
      }
      return true
    },
    remove (id) {
      if (!connections.some((connection) => connection.id === id)) return false
      save(connections.filter((connection) => connection.id !== id))
      return true
    },
    paid: () => kept.get(PAID_NAME) === 'on',
    setPaid (on) {
      if (on) kept.set(PAID_NAME, 'on')
      else kept.remove(PAID_NAME)
      changed()
    },
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
}
