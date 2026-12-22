// The signed thinking a model sent in one call, kept in memory so the next call of the same conversation can hand it back. The signatures never reach a caller:
// `stream-mapping.ts` turns none of them into an item, and this store has no way out of the process (no file, no report, no return value of a call). A turn is
// found by the key of the conversation (which the provider makes from the caller the router names, never from anything the caller wrote), the connection, the
// model and the hash of the turn (`replay-turns.ts`). A turn that is not found is sent as the history it always was.
import { hmac, randomKey } from '../../../standards/llm/bytes.js'
import type { FinishedTurn, KeptBlock } from './replay-turns.js'

// What the store keeps is bounded on every side. All provisional: they are sized to the built-in agent, the longest conversation a person starts (a task may
// run 100 steps, each a turn with thinking), and a real run of it settles them. A turn that is lost only goes back as history, as it did before.
/** Turns kept of one conversation, the oldest dropped first: a task of 100 steps and room for the turns of a person who goes on. */
export const MAX_TURNS = 128
/** The most one turn may weigh: a step of the agent writes up to 32,000 tokens (about 128 KiB of words) and a summary of thinking is small beside it. */
export const MAX_TURN_BYTES = 256 * 1024
/** All turns kept, in the bytes of their JSON: one long conversation at its most, and then the conversation least recently used goes first. */
export const MAX_BYTES = 16 * 1024 * 1024
/** Conversations kept, whatever their weight, so the table of them stays small. */
export const MAX_CONVERSATIONS = 256
/** A conversation not asked or added to for this long is forgotten: what a person leaves open is not kept for ever, and the service's own cache of it is gone by then. */
export const IDLE_MS = 60 * 60 * 1000

/** What a call is known by: the connection, the model, the key of the conversation (`standards/llm/conversation-key.ts`) and the key the call is made with. */
export interface TurnKey {
  readonly connection: string
  readonly model: string
  readonly conversation: string
  /** The connection's secret as it is now. A turn kept under another is not given back, since it was signed for a call made with that key. */
  readonly key: string
}

/** The turns of one conversation, as one call sees them. */
export interface TurnScope {
  /** The blocks kept of the turn with `hash`, or undefined. Using a conversation keeps it from expiring. */
  find (hash: string): readonly KeptBlock[] | undefined
  keep (turn: FinishedTurn): void
}

/** What a store holds, counted: the conversations, the turns of them, and the bytes of those (their JSON). */
export interface ThinkingHeld {
  readonly conversations: number
  readonly turns: number
  readonly bytes: number
}

export interface ThinkingStore {
  scope (key: TurnKey): Promise<TurnScope>
  /** Forgets everything kept for a connection: it was removed. */
  forget (connection: string): void
  /** What is held now, of one connection or of all: counts only, for a report and a test. */
  held (connection?: string): ThinkingHeld
}

interface Conversation {
  readonly connection: string
  readonly turns: Map<string, FinishedTurn>
  bytes: number
  touched: number
}

export function createThinkingStore (now: () => number = Date.now, secret: Uint8Array = randomKey()): ThinkingStore {
  /** Least recently used first: a conversation is moved to the end when it is used. */
  const conversations = new Map<string, Conversation>()
  /** Which key each connection's turns were kept under, as a keyed hash of it: the key itself is never held here. */
  const tags = new Map<string, string>()
  let total = 0

  function drop (id: string): void {
    const gone = conversations.get(id)
    if (gone === undefined) return
    total -= gone.bytes
    conversations.delete(id)
  }

  function forgetTurns (connection: string): void {
    for (const [id, held] of [...conversations]) if (held.connection === connection) drop(id)
  }

  function expire (at: number): void {
    for (const [id, held] of conversations) {
      if (at - held.touched <= IDLE_MS) return
      drop(id)
    }
  }

  function use (id: string, at: number): Conversation | undefined {
    const held = conversations.get(id)
    if (held === undefined) return undefined
    held.touched = at
    conversations.delete(id)
    conversations.set(id, held)
    return held
  }

  function dropOldestTurn (held: Conversation): void {
    const [oldest] = held.turns
    if (oldest === undefined) return
    held.turns.delete(oldest[0])
    held.bytes -= oldest[1].bytes
    total -= oldest[1].bytes
  }

  return {
    scope: async ({ connection, model, conversation, key }) => {
      const tag = await hmac(secret, key)
      if (tags.get(connection) !== tag) {
        forgetTurns(connection)
        tags.set(connection, tag)
      }
      const id = JSON.stringify([connection, model, conversation])
      return {
        find: (hash) => {
          const at = now()
          expire(at)
          return use(id, at)?.turns.get(hash)?.content
        },
        keep: (turn) => {
          if (turn.bytes > MAX_TURN_BYTES) return
          const at = now()
          expire(at)
          const held = use(id, at) ?? { connection, turns: new Map<string, FinishedTurn>(), bytes: 0, touched: at }
          conversations.set(id, held)
          const same = held.turns.get(turn.hash)
          if (same !== undefined) {
            held.bytes -= same.bytes
            total -= same.bytes
            held.turns.delete(turn.hash)
          }
          held.turns.set(turn.hash, turn)
          held.bytes += turn.bytes
          total += turn.bytes
          while (held.turns.size > MAX_TURNS) dropOldestTurn(held)
          while (conversations.size > MAX_CONVERSATIONS || total > MAX_BYTES) {
            const [first] = conversations.keys()
            if (first === undefined || (first === id && held.turns.size === 0)) break
            if (first === id) dropOldestTurn(held)
            else drop(first)
          }
        }
      }
    },
    forget: (connection) => {
      tags.delete(connection)
      forgetTurns(connection)
    },
    held: (connection) => {
      const mine = [...conversations.values()].filter((held) => connection === undefined || held.connection === connection)
      return { conversations: mine.length, turns: mine.reduce((sum, held) => sum + held.turns.size, 0), bytes: mine.reduce((sum, held) => sum + held.bytes, 0) }
    }
  }
}
