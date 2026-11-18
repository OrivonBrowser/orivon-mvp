// The person's connections to language models, kept per profile in one small file beside the browser's other profile files, and in memory
// alone in a private session. The file holds descriptions only: a secret is in the credential vault, under the same id.
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { MAX_CONNECTIONS, connectionOf, modelsOf, newConnectionId } from './connection.js'
import type { ModelConnection, NewConnection } from './connection.js'
import type { StoredChoice } from './model-choice.js'
import type { ModelEntry } from './model-types.js'

const FILE_VERSION = 1

export type ConnectionRefusal = 'too-many' | 'invalid'

export interface ConnectionStore {
  list (): readonly ModelConnection[]
  get (id: string): ModelConnection | undefined
  /** Keeps a new connection. Refused when the description is wrong or the person has as many as are kept. */
  add (input: NewConnection): { readonly ok: true, readonly connection: ModelConnection } | { readonly ok: false, readonly reason: ConnectionRefusal }
  /** Keeps the models the service listed now, and when. Returns the connection as it is now, or undefined when there is none or the list is not one. */
  setModels (id: string, models: readonly ModelEntry[]): ModelConnection | undefined
  /** Keeps what the person chose for the connection, replacing the choice held (a field left out is the default again). Returns the connection as it is now, or undefined when there is none. */
  setChoice (id: string, choice: StoredChoice): ModelConnection | undefined
  /** Forgets a connection. False when there was none. */
  remove (id: string): boolean
  /** Told after every change. Returns the removal. */
  onChange (listener: () => void): () => void
}

export interface ConnectionStoreOptions {
  readonly path: string
  readonly now: () => number
  /** A private session keeps its connections in memory and reads and writes no file. */
  readonly privateSession?: boolean
}

function readAll (path: string): ModelConnection[] {
  if (!existsSync(path)) return []
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown, connections?: unknown }
    if (parsed.version !== FILE_VERSION || !Array.isArray(parsed.connections)) return []
    const seen = new Set<string>()
    return parsed.connections.map(connectionOf).filter((connection): connection is ModelConnection => {
      if (connection === undefined || seen.has(connection.id)) return false
      seen.add(connection.id)
      return true
    }).slice(0, MAX_CONNECTIONS)
  } catch {
    return []
  }
}

export function createConnectionStore (options: ConnectionStoreOptions): ConnectionStore {
  const isPrivate = options.privateSession === true
  let connections = isPrivate ? [] : readAll(options.path)
  const listeners = new Set<() => void>()

  function save (): void {
    if (!isPrivate) {
      mkdirSync(dirname(options.path), { recursive: true })
      writeFileAtomic(options.path, JSON.stringify({ version: FILE_VERSION, connections }), 0o600)
    }
    for (const listener of [...listeners]) listener()
  }

  return {
    list: () => connections,
    get: (id) => connections.find((connection) => connection.id === id),
    add (input) {
      if (connections.length >= MAX_CONNECTIONS) return { ok: false, reason: 'too-many' }
      const made = connectionOf({ ...input, id: newConnectionId(), addedAt: options.now() })
      if (made === undefined) return { ok: false, reason: 'invalid' }
      const before = connections
      connections = [...connections, made]
      try {
        save()
      } catch (error) {
        connections = before
        throw error
      }
      return { ok: true, connection: made }
    },
    setModels (id, models) {
      const before = connections
      const held = before.find((connection) => connection.id === id)
      const kept = modelsOf(models)
      if (held === undefined || kept === undefined) return undefined
      const next: ModelConnection = { ...held, models: kept, refreshedAt: options.now() }
      connections = before.map((connection) => connection === held ? next : connection)
      try {
        save()
      } catch (error) {
        connections = before
        throw error
      }
      return next
    },
    setChoice (id, choice) {
      const before = connections
      const held = before.find((connection) => connection.id === id)
      if (held === undefined) return undefined
      const { model: _model, effort: _effort, ...rest } = held
      const next: ModelConnection = { ...rest, ...(choice.model === undefined ? {} : { model: choice.model }), ...(choice.effort === undefined ? {} : { effort: choice.effort }) }
      connections = before.map((connection) => connection === held ? next : connection)
      try {
        save()
      } catch (error) {
        connections = before
        throw error
      }
      return next
    },
    remove (id) {
      const before = connections
      if (!before.some((connection) => connection.id === id)) return false
      connections = before.filter((connection) => connection.id !== id)
      try {
        save()
      } catch (error) {
        connections = before
        throw error
      }
      return true
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
