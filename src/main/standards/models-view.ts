// What the Models page is told: the person's Claude Code as a row where it stands in the order `LLM_0_1` asks its providers, with its health in fixed words and
// its calls and tokens today. Plain TypeScript over what the service and the registry say. A row never holds a key, a token, an address, a prompt or an
// answer: it is the shape the page may be told, and a test holds every field of it to that.
import { entriesOf } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { CLAUDE_CODE_ID } from './claude-code/limits.js'
import type { ClaudeCodeView } from './claude-code/claude-code-service.js'
import type { CallUsage } from './model-providers/call-ledger.js'
import { FAILURE_KINDS, FAILURE_WORDS } from './model-providers/failure-kinds.js'
import type { FailureKind } from './model-providers/failure-kinds.js'
import { choiceView } from './model-providers/model-choice.js'
import type { ChoiceView } from './model-providers/model-choice.js'
import type { ConnectionState } from './model-providers/model-health.js'
import type { Billing } from './model-providers/model-types.js'

export const MODEL_CODE = 'LLM_0_1'

export interface ModelRowView {
  /** `CLAUDE_CODE_ID`. */
  readonly id: string
  readonly kind: 'claude-code'
  /** The id of the bundled mark shown beside the name. */
  readonly icon?: string
  /** The words for the kind. */
  readonly kindLabel: string
  readonly name: string
  readonly billing: Billing
  /** The program on this computer. */
  readonly local: boolean
  /** Whether its row among the integrations is on: a row that is off is skipped by every call. */
  readonly on: boolean
  /** Its place among every row that answers `LLM_0_1`, from 1; providers are asked in this order. */
  readonly position: number
  /** The models it lists now, each with what the program says of it and the efforts it takes: the person's choice is made from these. */
  readonly models: ChoiceView['models']
  /** What the person chose, and whether the program still offers it: a call that names no model runs `choice.model` while it is listed, and `choice.defaultModel` otherwise. */
  readonly choice: Omit<ChoiceView, 'models'>
  readonly state: ConnectionState
  /** The failure kind behind a state that is not `connected`, or an empty string. */
  readonly reason: string
  /** The fixed words of the failure kind, or an empty string. */
  readonly words: string
  readonly since?: number
  readonly retryAt?: number
  /** Calls that began today (this computer's day) and the tokens they used. */
  readonly calls: number
  readonly inputTokens: number
  readonly outputTokens: number
  /** Its version and the plan its login names, from the last check, and where its models come from (`detected`, `fallback` with the reason, or `not-asked` before it was asked). */
  readonly program: { readonly version: string, readonly plan: string, readonly modelsFrom: 'detected' | 'fallback' | 'not-asked', readonly modelsFallback: string }
}

export interface ModelsList {
  readonly isPrivate: boolean
  readonly rows: readonly ModelRowView[]
  /** Rows in the order that answer `LLM_0_1` and are not the person's Claude Code: they take a place in the order, and are listed under Nodes. */
  readonly others: number
  readonly claudeConnected: boolean
}

export interface ModelsInput {
  /** The rows of the registry that answer `LLM_0_1`, in the person's order. */
  readonly group: readonly Pick<IntegrationEntry, 'id' | 'state'>[]
  readonly claude: ClaudeCodeView
  readonly usage: CallUsage | undefined
  readonly isPrivate: boolean
}

const wordsOf = (reason: string): string => (FAILURE_KINDS as readonly string[]).includes(reason) ? FAILURE_WORDS[reason as FailureKind] : ''

/** The start of the day `now` falls in, on this computer's clock: what "today" counts calls from. */
export function startOfDay (now: number): number {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}

/** The rows of the registry that answer `LLM_0_1`, in the person's order. */
export const modelGroupOf = (entries: readonly IntegrationEntry[]): IntegrationEntry[] => entriesOf(entries, 'network-node', MODEL_CODE)

/** The part of the choice the row states: its models are the row's own. */
const choiceOf = ({ models: _models, ...choice }: ChoiceView): Omit<ChoiceView, 'models'> => choice

export function modelsList (input: ModelsInput): ModelsList {
  const { claude, group } = input
  const rows: ModelRowView[] = []
  if (claude.connected) {
    const list = claude.modelList
    const offered = choiceView(list.models.map((model) => ({ id: model.entry.id, name: model.entry.name, description: model.description, effortLevels: model.effortLevels })), list.defaultId, claude.choice)
    const at = group.findIndex((entry) => entry.id === claude.rowId)
    rows.push({
      id: CLAUDE_CODE_ID,
      kind: 'claude-code',
      icon: 'claude',
      kindLabel: 'Your Claude Code',
      name: 'Claude Code',
      billing: 'subscription',
      local: true,
      // A row that is not in the registry yet is listed after the rows that are, unplaced.
      on: group[at]?.state !== 'off',
      position: at < 0 ? group.length + 1 : at + 1,
      models: offered.models,
      choice: choiceOf(offered),
      state: claude.state,
      reason: claude.reason,
      words: wordsOf(claude.reason),
      ...(claude.since === undefined ? {} : { since: claude.since }),
      ...(claude.retryAt === undefined ? {} : { retryAt: claude.retryAt }),
      calls: input.usage?.calls ?? 0,
      inputTokens: input.usage?.inputTokens ?? 0,
      outputTokens: input.usage?.outputTokens ?? 0,
      program: { version: claude.lastCheck?.version ?? '', plan: claude.lastCheck?.plan ?? '', modelsFrom: list.source, modelsFallback: list.why }
    })
  }
  return {
    isPrivate: input.isPrivate,
    rows,
    others: group.filter((entry) => entry.id !== claude.rowId).length,
    claudeConnected: claude.connected
  }
}
