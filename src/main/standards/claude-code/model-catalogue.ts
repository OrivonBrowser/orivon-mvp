// What the model library states of Anthropic's models: their windows, output limits and whether they read pictures, which bound the models the person's
// Claude Code lists. The library is loaded when first asked, never when the browser starts.
import type { Catalogue } from '../model-providers/rows.js'

interface LibraryModel { readonly id: string, readonly name: string, readonly contextWindow: number, readonly maxTokens: number, readonly input: readonly string[] }

let held: Catalogue | undefined

export async function libraryCatalogue (): Promise<Catalogue> {
  if (held !== undefined) return held
  const models = Object.values((await import('@earendil-works/pi-ai/providers/anthropic.models')).ANTHROPIC_MODELS) as LibraryModel[]
  held = new Map(models.map((model) => [model.id, { name: model.name, contextTokens: model.contextWindow, outputTokens: model.maxTokens, tools: true, images: model.input.includes('image') }]))
  return held
}
