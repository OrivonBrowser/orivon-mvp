// How a report reads what sites did through `LanguageModel`, the web's Prompt API over the person's models: sessions made, and prompts by how they
// ended. Counts of the run, kept here because the page-facing half lives in a tab's preload and tells main one word at a time
// (`prompt-api-ipc.ts`); they name no site, no model and nothing a page asked or was answered.

/** The words a preload may count: a session made, and the ways a prompt ends. */
export const PROMPT_API_WORDS = ['session', 'answered', 'quota', 'budget', 'failed', 'aborted'] as const
export type PromptApiWord = typeof PROMPT_API_WORDS[number]

export interface PromptApiReading {
  readonly sessions: number
  readonly prompts: { readonly answered: number, readonly quota: number, readonly budget: number, readonly failed: number, readonly aborted: number }
}

/** A count past this is not counted further: it is a report, not a ledger. */
const CEILING = 1_000_000_000
const counts: Record<PromptApiWord, number> = { session: 0, answered: 0, quota: 0, budget: 0, failed: 0, aborted: 0 }

export function isPromptApiWord (value: unknown): value is PromptApiWord {
  return typeof value === 'string' && (PROMPT_API_WORDS as readonly string[]).includes(value)
}

/** Counts one word; anything that is not one of them is dropped. */
export function notePromptApi (word: unknown): void {
  if (isPromptApiWord(word) && counts[word] < CEILING) counts[word] += 1
}

/** What sites did through `LanguageModel` in this run, for the `browser` block of a report. */
export function promptApiReading (): PromptApiReading {
  return { sessions: counts.session, prompts: { answered: counts.answered, quota: counts.quota, budget: counts.budget, failed: counts.failed, aborted: counts.aborted } }
}

/** Starts the run's counts again; for a test. */
export function resetPromptApiReading (): void {
  for (const word of PROMPT_API_WORDS) counts[word] = 0
}
