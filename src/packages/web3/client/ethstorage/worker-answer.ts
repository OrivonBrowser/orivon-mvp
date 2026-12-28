// What a checker's worker answers to one message: the versioned hash of the piece it was given, or a fixed word when it could not make one.
// The worker script is this over `postMessage`, so what it does with a message is what the specs run, with no worker.
import { pieceHash } from './commit.js'
import type { Committer } from './commit.js'

export type WorkerAnswer = { readonly id: number, readonly hash: Uint8Array } | { readonly id: number, readonly error: string }

/** The answer to `message`, or null when it is not `{ id, piece }`: a worker answers nothing it was not asked. */
export function answerOf (message: unknown, commit: Committer): WorkerAnswer | null {
  if (typeof message !== 'object' || message === null) return null
  const { id, piece } = message as { id?: unknown, piece?: unknown }
  if (typeof id !== 'number' || !(piece instanceof Uint8Array)) return null
  try {
    return { id, hash: pieceHash(piece, commit) }
  } catch {
    return { id, error: 'the piece could not be hashed' }
  }
}
