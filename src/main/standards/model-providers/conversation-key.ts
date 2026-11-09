// The key a service is given in place of a conversation id. The id is the caller's: a site chooses it, and a service that was given it as it was written would
// hold a name two sites could share and a text one site could guess of another. See README.md's Design notes for what this does and does not close.
import { createHmac, randomBytes } from 'node:crypto'

/** The conversation key of `conversationId`, as written by `caller`. */
export type ConversationKeys = (caller: string, conversationId: string) => string

/** Keys under `key`, which is 32 random bytes of this process unless a test gives one; nothing keeps it, so a restart makes other keys. */
export function createConversationKeys (key: Uint8Array = randomBytes(32)): ConversationKeys {
  return (caller, conversationId) => createHmac('sha256', key).update(JSON.stringify([caller, conversationId])).digest('base64url')
}
