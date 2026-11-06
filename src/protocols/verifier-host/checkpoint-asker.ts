// How a test network's light client, or Gnosis Chain's, gets the checkpoint it starts from: only main can ask the beacon servers (through its own request path, and
// with the checks that make an answer a trust root), so the host posts `checkpoint-wanted` and main answers `checkpoint-given`. A question is a
// message with an id; an answer that does not come in time is no answer, and the client starts from the checkpoint its config holds.

import type { EthTestNetwork, FromHost, ToHost } from './protocol.js'

/** Longer than main's own attempt (ten seconds in all), so the host gives up on a silent main and never on a slow one. */
export const CHECKPOINT_WAIT_MS = 15_000

export interface CheckpointAsker {
  /** The root main gave for the network, or undefined when it gave none or did not answer in time. Never rejects. */
  ask: (network: EthTestNetwork | 'gnosis') => Promise<string | undefined>
  /** Main's answer to a question. One for a question that is not open is dropped. */
  reply: (message: Extract<ToHost, { type: 'checkpoint-given' }>) => void
}

export function createCheckpointAsker (post: (message: FromHost) => void, waitMs = CHECKPOINT_WAIT_MS): CheckpointAsker {
  let next = 1
  const pending = new Map<number, (root: string | undefined) => void>()
  return {
    async ask (network) {
      const id = next++
      return await new Promise<string | undefined>((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          resolve(undefined)
        }, waitMs)
        pending.set(id, (root) => {
          clearTimeout(timer)
          resolve(root)
        })
        post({ type: 'checkpoint-wanted', id, network })
      })
    },
    reply (message) {
      const answer = pending.get(message.id)
      if (answer === undefined) return
      pending.delete(message.id)
      answer(message.root)
    }
  }
}
