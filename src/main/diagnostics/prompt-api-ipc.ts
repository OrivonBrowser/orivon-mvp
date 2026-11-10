// Where a Web3site tab's `LanguageModel` tells main what happened, one word at a time (`PROMPT_API_COUNT_CHANNEL`). The message is one of the words of
// `prompt-api-hook.ts` and nothing else; main reads it strictly and counts it. It takes no site from the message and keeps none.
import { PROMPT_API_COUNT_CHANNEL } from '../channels.js'
import { notePromptApi } from './prompt-api-hook.js'

export interface PromptApiIpcDeps {
  readonly ipc: { readonly on: (channel: string, listener: (event: unknown, raw: unknown) => void) => void }
}

export function registerPromptApiIpc (deps: PromptApiIpcDeps): void {
  deps.ipc.on(PROMPT_API_COUNT_CHANNEL, (_event, raw) => { notePromptApi(raw) })
}
