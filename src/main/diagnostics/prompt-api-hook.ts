// How a report reads what sites did through `LanguageModel`, the web's Prompt API over the person's models: sessions made, the two ways making one
// is refused before any prompt, and prompts by how they ended. Counts of the run, kept here because the page-facing half lives in a tab's preload and
// tells main one word at a time (`prompt-api-ipc.ts`); they name no site, no model and nothing a page asked or was answered. A word from a page that is
// no registered Web3site is counted a second time under `websites`, so the report tells the two kinds of page apart without naming one.

/** The words a preload may count: a session made, the ways a prompt ends, and the ways a session is refused (the person said no, or no click had come). */
export const PROMPT_API_WORDS = ['session', 'answered', 'quota', 'budget', 'failed', 'aborted', 'declined', 'needs-click'] as const
export type PromptApiWord = typeof PROMPT_API_WORDS[number]

export interface PromptApiTally {
  readonly sessions: number
  readonly refused: { readonly declined: number, readonly needsClick: number }
  readonly prompts: { readonly answered: number, readonly quota: number, readonly budget: number, readonly failed: number, readonly aborted: number }
}

export interface PromptApiReading extends PromptApiTally {
  /** The part of every count above that came from a page that is not a registered Web3site: an ordinary website. */
  readonly websites: PromptApiTally
}

/** A count past this is not counted further: it is a report, not a ledger. */
const CEILING = 1_000_000_000
const blank = (): Record<PromptApiWord, number> => ({ session: 0, answered: 0, quota: 0, budget: 0, failed: 0, aborted: 0, declined: 0, 'needs-click': 0 })
const counts = blank()
const websiteCounts = blank()

/** Whether an origin is an ordinary website. Filled once the broker exists (`../consent/code-grant-subsystem.ts`); until then every page counts as one. */
let isWebsite: (origin: string) => boolean = () => true

export function setWebsiteLookup (next: typeof isWebsite): void {
  isWebsite = next
}

/** True for the origin of a page that is no registered Web3site, and for a frame that names no origin. It never throws. */
export function isWebsiteOrigin (origin: string | null): boolean {
  if (origin === null) return true
  try {
    return isWebsite(origin)
  } catch {
    return true
  }
}

export function isPromptApiWord (value: unknown): value is PromptApiWord {
  return typeof value === 'string' && (PROMPT_API_WORDS as readonly string[]).includes(value)
}

/** Counts one word, under `websites` as well when the page is one; anything that is not one of the words is dropped. */
export function notePromptApi (word: unknown, website = false): void {
  if (!isPromptApiWord(word)) return
  if (counts[word] < CEILING) counts[word] += 1
  if (website && websiteCounts[word] < CEILING) websiteCounts[word] += 1
}

const tallyOf = (of: Record<PromptApiWord, number>): PromptApiTally => ({
  sessions: of.session,
  refused: { declined: of.declined, needsClick: of['needs-click'] },
  prompts: { answered: of.answered, quota: of.quota, budget: of.budget, failed: of.failed, aborted: of.aborted }
})

/** What sites did through `LanguageModel` in this run, for the `browser` block of a report. */
export function promptApiReading (): PromptApiReading {
  return { ...tallyOf(counts), websites: tallyOf(websiteCounts) }
}

/** Starts the run's counts again; for a test. */
export function resetPromptApiReading (): void {
  for (const word of PROMPT_API_WORDS) { counts[word] = 0; websiteCounts[word] = 0 }
}
