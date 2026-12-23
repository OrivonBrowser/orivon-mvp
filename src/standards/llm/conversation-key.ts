// The key a service is given in place of a conversation id. The id is the caller's: a site chooses it, and a service that was given it as it was written would
// hold a name two sites could share and a text one site could guess of another. What this does not close: one service still sees that two calls share a key.
import { hmac, randomKey } from './bytes.js'

/** The conversation key of `conversationId`, as written by `caller`. */
export type ConversationKeys = (caller: string, conversationId: string) => Promise<string>

/** Keys under `key`, which is 32 random bytes of this run unless a test gives one; nothing keeps it, so a restart makes other keys. */
export function createConversationKeys (key: Uint8Array = randomKey()): ConversationKeys {
  return async (caller, conversationId) => await hmac(key, JSON.stringify([caller, conversationId]))
}
