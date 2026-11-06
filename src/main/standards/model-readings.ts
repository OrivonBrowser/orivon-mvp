// What a bug report says of the model connections: each one's kind, how it is paid, its state, its calls, and what decides whether a call reaches it
// (its place among the rows that answer `LLM_0_1`, whether its row is on, whether its key outlives this run). Fixed words and counts, never a name, an
// address, a key or what was asked. Plain TypeScript over what the services and the registry say.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { ModelReading } from '../diagnostics/diagnostics-facts.js'
import type { ClaudeCodeStatus } from './claude-code/claude-code-service.js'
import { CLAUDE_ROW_ID } from './claude-code/claude-code-service.js'
import { rowIdOf } from './model-providers/connection.js'
import type { ConnectionView, ModelStatus } from './model-providers/model-service.js'

export interface ReadingInput {
  /** `statuses()` and `connections()` of the service: the same connections in the same order. */
  readonly statuses: readonly ModelStatus[]
  readonly connections: readonly Pick<ConnectionView, 'id'>[]
  readonly claude: ClaudeCodeStatus | undefined
  /** The rows of the registry that answer `LLM_0_1`, in the person's order. */
  readonly group: readonly Pick<IntegrationEntry, 'id' | 'state'>[]
  /** Whether keys outlive this run; undefined until the keyring has been asked. */
  readonly keysPersist: boolean | undefined
}

export function modelReadings (input: ReadingInput): ModelReading[] {
  const placed = (rowId: string): Pick<ModelReading, 'position' | 'on'> => {
    const at = input.group.findIndex((entry) => entry.id === rowId)
    const entry = input.group[at]
    return entry === undefined ? {} : { position: at + 1, on: entry.state !== 'off' }
  }
  const readings: ModelReading[] = input.statuses.map((status, at) => ({
    ...status,
    ...placed(rowIdOf(input.connections[at]?.id ?? '')),
    ...(status.local || input.keysPersist === undefined ? {} : { keys: input.keysPersist ? 'kept' : 'this-run' })
  }))
  if (input.claude !== undefined) readings.push({ ...input.claude, ...placed(CLAUDE_ROW_ID) })
  return readings
}
