// What the spec of the models a Web3site is offered shares: a page call that reads `respond` to its end the way a site does and reports the items, the
// final value and the error (its code and its words) as plain data, the words that must not reach a site, and the text of a result with its text blanked.
import type { Page } from 'playwright'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { MODEL_CODE } from './model-support.js'

/** What a page saw of one `respond`: the items in order, the final value, and the error that ended it. */
export interface SiteAnswer {
  readonly items: ReadonlyArray<Record<string, unknown>>
  readonly final: Record<string, unknown> | null
  readonly error: { readonly code: string, readonly message: string } | null
}

/** One request of `LLM_0_1` for a user message, as a page makes it. */
export const asking = (prompt: string, model?: string): Record<string, unknown> => ({
  ...(model === undefined ? {} : { model }),
  input: [{ role: 'user', parts: [{ type: 'text', text: prompt }] }]
})

/** Reads `respond` of `request` from the handle the page holds, to its end. */
export async function siteRespond (site: AppServer, view: Page, request: Record<string, unknown>): Promise<SiteAnswer> {
  return await pageCall(site, view, async (code: string, asked: Record<string, unknown>): Promise<SiteAnswer> => {
    type Stream = AsyncIterable<Record<string, unknown>> & { result: Promise<Record<string, unknown>> }
    const handle = await (window as unknown as { orivon: { use: (code: string) => Promise<Record<string, (...args: unknown[]) => Stream> | null> } }).orivon.use(code)
    if (handle === null) throw new Error(`no handle for ${code}`)
    const items: Array<Record<string, unknown>> = []
    let error: { code: string, message: string } | null = null
    let final: Record<string, unknown> | null = null
    const failed = (thrown: unknown): { code: string, message: string } => {
      const found = thrown as { code?: string, message?: string }
      return { code: found.code ?? 'none', message: found.message ?? String(thrown) }
    }
    try {
      const stream = handle['respond']!(asked)
      try {
        for await (const item of stream) items.push(JSON.parse(JSON.stringify(item)) as Record<string, unknown>)
      } catch (thrown) {
        error = failed(thrown)
      }
      try {
        final = JSON.parse(JSON.stringify(await stream.result)) as Record<string, unknown>
      } catch (thrown) {
        error ??= failed(thrown)
      }
    } catch (thrown) {
      error = failed(thrown)
    }
    return { items, final, error }
  }, MODEL_CODE, request)
}

/** What a refusal a site reads must never say: a service, a plan, the program, a key, a sign-in, the person's own computer, or which connection it was. */
export const FORBIDDEN_WORDS = /openai|anthropic|claude|chatgpt|gpt|gemini|google|\bxai\b|grok|openrouter|ollama|llama|\bplans?\b|subscription|\bmax\b|program|this computer|\blocal\b|\bkeys?\b|sign-?in|signed|balance|quota|credit|usage limit|resets?|connection|service|server|fixture|scripted/i

/** The answer as JSON with every text blanked: what a site reads besides the text. */
export const besideText = (answer: SiteAnswer): string => JSON.stringify(answer, (key, value: unknown) => key === 'text' ? '<text>' : value)

/** The text the items of an answer hold, joined. */
export const textOf = (answer: SiteAnswer): string => answer.items.filter((item) => item['type'] === 'text').map((item) => item['text'] as string).join('')
