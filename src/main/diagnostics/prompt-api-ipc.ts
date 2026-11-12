// Where a tab's `LanguageModel` tells main what happened, one word at a time (`PROMPT_API_COUNT_CHANNEL`). The message is one of the words of
// `prompt-api-hook.ts` and nothing else; main reads it strictly and counts it. The only thing taken from the sender is whether its frame belongs to
// a registered Web3site, to count the word under websites too; no site is taken from the message or kept.
import { originFromSenderFrame } from '../../broker/policy/origin.js'
import type { SenderFrameLike } from '../../broker/policy/origin.js'
import { PROMPT_API_COUNT_CHANNEL } from '../channels.js'
import { isWebsiteOrigin, notePromptApi } from './prompt-api-hook.js'

export interface PromptApiIpcDeps {
  readonly ipc: { readonly on: (channel: string, listener: (event: unknown, raw: unknown) => void) => void }
}

/** The frame that sent the word, read the way the broker reads one; a frame that is gone or names no origin is none. */
function senderFrameOf (event: unknown): SenderFrameLike | null {
  return typeof event === 'object' && event !== null ? (event as { senderFrame?: SenderFrameLike | null }).senderFrame ?? null : null
}

export function registerPromptApiIpc (deps: PromptApiIpcDeps): void {
  deps.ipc.on(PROMPT_API_COUNT_CHANNEL, (event, raw) => { notePromptApi(raw, isWebsiteOrigin(originFromSenderFrame(senderFrameOf(event)))) })
}
