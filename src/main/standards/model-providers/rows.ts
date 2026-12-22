// What the connection to the person's Claude Code shares with the rows and the registry: the id of a connection's row, the catalogue a list of models reads
// its limits from, the places a connection is put into the process, what a row says is wrong, and the bounds of a streamed item. Plain TypeScript.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { CodeProvider } from '../standard-router.js'
import type { ConnectionCondition } from './model-health.js'

/** The longest model id a request or a stored choice may name. */
export const MAX_MODEL_ID = 128
/** The bounds of one item of an answer: a piece of text, the arguments of a tool call, and an id. */
export const MAX_ITEM_TEXT = 16384
export const MAX_CALL_ARGUMENTS = 65000
export const MAX_ID = 64

const CONNECTION_ID = /^model-[a-f0-9]{12}$/

export const rowIdOf = (connectionId: string): string => `builtin:${connectionId}`
/** Whether `rowId` is the row of a model connection, which is the only kind of row a connection's condition is read for. */
export const isModelRowId = (rowId: string): boolean => rowId.startsWith('builtin:') && CONNECTION_ID.test(rowId.slice('builtin:'.length))

export interface CatalogueEntry {
  readonly name: string
  readonly contextTokens: number
  readonly outputTokens: number
  readonly tools: boolean
  readonly images: boolean
}
export type Catalogue = ReadonlyMap<string, CatalogueEntry>

/** What a connection is put into the process through: the standards' providers and the person's registry. */
export interface ModelPlaces {
  addProvider (provider: CodeProvider): void
  removeProvider (id: string): void
  /** Makes the provider the one that answers for the row. Returns the removal. */
  bind (rowId: string, providerId: string): () => void
  seedRows (rows: readonly NewBuiltIn[]): void
  retireRows (ids: readonly string[]): void
}

/** What a row says is wrong with its connection; `words` are fixed. */
export type RowCondition = Pick<ConnectionCondition, 'state' | 'words' | 'since' | 'strikes'>

/** The kinds a connection has been of, which is how a bug report names a recorded call's connection. */
export const CONNECTION_KINDS = ['openai', 'anthropic', 'gemini', 'xai', 'openrouter', 'ollama', 'openai-compatible', 'chatgpt-plan'] as const
