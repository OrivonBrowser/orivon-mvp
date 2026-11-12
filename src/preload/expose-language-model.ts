// Installs `LanguageModel`, the web's Prompt API over `LLM_0_1`, into the top frame of an ordinary tab whose page is a secure context, whatever site it shows
// (./surface/language-model.ts is the page-facing half; ./surface/language-model-core.ts the half that holds the sessions). Called from ./ordinary-tab.ts, so it runs in a tab's
// top frame only and never in an extension's own page. A page that is not a secure context keeps what the engine defines: the interface is a secure-context one, and such a
// page's script can be written by anyone on the way to it. It must run AFTER `exposeOrivon()` and BEFORE `exposeFetchRoute()`: the installer reads its page-caller check from the
// internal-net slot the first creates and the second releases.
//
// Every call the core makes is the one `orivon.use` makes (./surface/use.ts), so the question, the deadlines, the daily budget and the words of a refusal are the browser's, and a page
// gets no other code through it. The click is read HERE, in the isolated world, where the page cannot rewrite `userActivation`. What it tells main is one word of
// ../main/diagnostics/prompt-api-hook.ts at a time.

import { contextBridge, ipcRenderer } from 'electron'
import { PROMPT_API_COUNT_CHANNEL } from '../main/channels.js'
import { createLanguageModelCore } from './surface/language-model-core.js'
import type { CoreEnv } from './surface/language-model-core.js'
import { installLanguageModel } from './surface/language-model.js'
import { useCallBridge, useRequestBridge, useStreamBridge } from './surface/use.js'

const CODE = 'LLM_0_1'

/** What the core reaches the browser through: `orivon.use`'s own round trips, for `LLM_0_1`'s one group. */
export const languageModelEnv: CoreEnv = {
  request: async (ask) => await useRequestBridge([CODE], ['respond'], ask),
  call: async (fn, args) => await useCallBridge(CODE, fn, args),
  stream: (request) => useStreamBridge(CODE, 'respond', [request]),
  activated: () => navigator.userActivation?.isActive === true,
  count: (word) => {
    try { ipcRenderer.send(PROMPT_API_COUNT_CHANNEL, word) } catch { /* a count that cannot be sent is not worth a failure */ }
  }
}

/** Fail-open like `exposeWebln()`: a page without `LanguageModel` is degraded, not broken, so a failure is logged and the rest of the preload goes on. */
export function exposeLanguageModel (): void {
  if ((globalThis as { isSecureContext?: unknown }).isSecureContext !== true) return
  if (typeof contextBridge.executeInMainWorld !== 'function') return
  try {
    contextBridge.executeInMainWorld({ func: installLanguageModel, args: [createLanguageModelCore(languageModelEnv)] })
  } catch (error) {
    console.error('[orivon] LanguageModel was not installed', error)
  }
}
