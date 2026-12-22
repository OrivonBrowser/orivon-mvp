// What a bug report says of the person's Claude Code as a model connection: its kind, how it is paid, its state, its calls, and what decides whether a call
// reaches it (its place among the rows that answer `LLM_0_1` and whether its row is on). Fixed words and counts, never a name, an address or what was
// asked. Plain TypeScript over what the service and the registry say.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { ModelReading } from '../diagnostics/model-reading.js'
import type { ClaudeCodeStatus } from './claude-code/claude-code-service.js'
import { CLAUDE_ROW_ID } from './claude-code/claude-code-service.js'

export interface ReadingInput {
  readonly claude: ClaudeCodeStatus | undefined
  /** The rows of the registry that answer `LLM_0_1`, in the person's order. */
  readonly group: readonly Pick<IntegrationEntry, 'id' | 'state'>[]
}

export function modelReadings (input: ReadingInput): ModelReading[] {
  if (input.claude === undefined) return []
  const at = input.group.findIndex((entry) => entry.id === CLAUDE_ROW_ID)
  const entry = input.group[at]
  return [{ ...input.claude, ...(entry === undefined ? {} : { position: at + 1, on: entry.state !== 'off' }) }]
}
