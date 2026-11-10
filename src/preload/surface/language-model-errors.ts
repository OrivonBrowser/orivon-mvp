// What a page is told when a call to `LLM_0_1` fails through `LanguageModel`. The words are the browser's own, the ones `orivon.use` gives, which
// name no provider, plan or program; only the name of the `DOMException` is the Prompt API's. A spent daily budget has words of its own that say
// whose limit it is and give no number, because the page is never told the budget or the total (it is the person's to set and to see).

import type { WireError } from './language-model-wire.js'

export const BUDGET_WORDS = "This site's daily limit for the AI model is spent."
const UNKNOWN_WORDS = 'The AI model could not answer.'
const MAX_WORDS = 200

/** The `DOMException` name each code of a refusal becomes. `refused` (the model declined) and the rest are not codes, so they are named where they arise. */
const NAMES: Readonly<Record<string, string>> = {
  denied: 'NotAllowedError',
  closed: 'AbortError',
  timeout: 'TimeoutError',
  unavailable: 'UnknownError',
  limit: 'UnknownError',
  invalid: 'OperationError'
}

/** The codes whose words the browser wrote for a page to read. Anything else (a broker fault) is told in words of this file's. */
const READABLE = new Set(['denied', 'closed', 'timeout', 'unavailable', 'limit', 'invalid'])

/** Whether a refusal is the daily budget being spent: the one `platformCode` a page may rely on. */
export function isBudgetRefusal (reason: unknown): boolean {
  const { code, platformCode } = (typeof reason === 'object' && reason !== null ? reason : {}) as { code?: unknown, platformCode?: unknown }
  return code === 'limit' && platformCode === 'budget'
}

/** A refusal from `use.request`, `use.call` or a stream read, as a page is told it. */
export function wireErrorOf (reason: unknown): WireError {
  if (isBudgetRefusal(reason)) return { name: 'NotAllowedError', message: BUDGET_WORDS }
  const { code, message } = (typeof reason === 'object' && reason !== null ? reason : {}) as { code?: unknown, message?: unknown }
  if (typeof code === 'string' && READABLE.has(code) && typeof message === 'string' && message.length > 0) {
    return { name: NAMES[code] ?? 'UnknownError', message: message.slice(0, MAX_WORDS) }
  }
  return { name: 'UnknownError', message: UNKNOWN_WORDS }
}

export const failure = (name: string, message: string): { readonly ok: false, readonly error: WireError } => ({ ok: false, error: { name, message } })
