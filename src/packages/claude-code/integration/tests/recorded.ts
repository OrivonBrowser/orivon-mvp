// What the program answered to the question of which models it offers, in the shape the real one was recorded giving: fourteen models, one of them `default`.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const RECORDED_MODELS: unknown[] = (JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../test/integrations/claude-code-models-answer.json', import.meta.url)), 'utf8')) as { response: { response: { models: unknown[] } } }).response.response.models
