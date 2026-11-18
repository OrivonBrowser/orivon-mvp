// What the Models page is told: the person's model connections as rows in the order `LLM_0_1` asks them, each with its health in fixed words and its
// calls and tokens today, and the choices the connect sheets offer. Plain TypeScript over what the services and the registry say. A row never holds a
// key, a token, an address, a prompt or an answer: it is the shape the page may be told, and a test holds every field of it to that.
import { entriesOf } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { CLAUDE_CODE_ID } from './claude-code/limits.js'
import type { ClaudeCodeView } from './claude-code/claude-code-service.js'
import type { CallUsage } from './model-providers/call-ledger.js'
import { MAX_CONNECTIONS, rowIdOf } from './model-providers/connection.js'
import { CONNECTION_KINDS, KINDS } from './model-providers/connection-kinds.js'
import type { ConnectionKind } from './model-providers/connection-kinds.js'
import { FAILURE_KINDS, FAILURE_WORDS } from './model-providers/failure-kinds.js'
import type { FailureKind } from './model-providers/failure-kinds.js'
import { choiceView } from './model-providers/model-choice.js'
import type { ChoiceView } from './model-providers/model-choice.js'
import type { ConnectionState } from './model-providers/model-health.js'
import { MODEL_CODE } from './model-providers/model-provider.js'
import type { Billing } from './model-providers/model-types.js'
import type { ConnectionView } from './model-providers/model-service.js'

/** The Claude connection is one row with its own kind: it holds no key, no address and no list a service gives. */
export type ModelKind = ConnectionKind | 'claude-code'

/**
 * The bundled mark each kind of connection shows beside its name (`src/renderer/assets/integrations/`): the service's own. A server
 * the person runs names no service, so its kind has none and its row draws the letter tile.
 */
export const MODEL_KIND_MARKS: Readonly<Partial<Record<ModelKind, string>>> = {
  openai: 'openai',
  'chatgpt-plan': 'openai',
  anthropic: 'anthropic',
  gemini: 'gemini',
  xai: 'xai',
  openrouter: 'openrouter',
  ollama: 'ollama',
  'claude-code': 'claude'
}

const markOfKind = (kind: ModelKind): { readonly icon?: string } => {
  const icon = MODEL_KIND_MARKS[kind]
  return icon === undefined ? {} : { icon }
}

export interface ModelRowView {
  /** The connection's id, `CLAUDE_CODE_ID` for the person's Claude Code. */
  readonly id: string
  readonly kind: ModelKind
  /** The id of the bundled mark of the service the kind names; absent for a server the person runs. */
  readonly icon?: string
  /** The words for the kind. */
  readonly kindLabel: string
  readonly name: string
  readonly billing: Billing
  /** A server of this computer or a home network, or the program on this computer. */
  readonly local: boolean
  /** Whether its row among the integrations is on: a row that is off is skipped by every call. */
  readonly on: boolean
  /** Its place among every row that answers `LLM_0_1`, from 1; a connection is asked in this order. */
  readonly position: number
  /** The models the connection lists now, each with what the program says of it (nothing for a service's model) and the efforts it takes: the person's choice is made from these. */
  readonly models: ChoiceView['models']
  /** What the person chose, and whether the connection still offers it: a call that names no model runs `choice.model` while it is listed, and `choice.defaultModel` otherwise. */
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
  /** What the person's Claude Code adds: its version and the plan its login names, from the last check, and where its models come from (`detected`, `fallback` with the reason, or `not-asked` before it was asked). */
  readonly program?: { readonly version: string, readonly plan: string, readonly modelsFrom: 'detected' | 'fallback' | 'not-asked', readonly modelsFallback: string }
}

/** A kind the connect sheets offer: a hosted service reached at its own address with a key, or a server of this computer or a home network. */
export interface ModelKindChoice {
  readonly kind: ConnectionKind
  readonly label: string
  readonly flow: 'key' | 'local'
  /** A hosted service's own address, which the person is not asked for. */
  readonly address?: string
  /** Whether the connection needs a key: `required`, or `optional` for a server that may not. */
  readonly key: 'required' | 'optional'
}

export interface ModelsList {
  readonly isPrivate: boolean
  readonly rows: readonly ModelRowView[]
  /** Rows in the order that answer `LLM_0_1` and are no connection of the person's: they take a place in the order, and are listed under Network nodes. */
  readonly others: number
  readonly kinds: readonly ModelKindChoice[]
  readonly canSignIn: boolean
  readonly canClaude: boolean
  readonly claudeConnected: boolean
  /** Whether another connection fits. */
  readonly full: boolean
  readonly fallbackToPerRequest: boolean
  /** Whether a key outlives this run. */
  readonly keysPersist: boolean
}

export const KIND_CHOICES: readonly ModelKindChoice[] = CONNECTION_KINDS.flatMap((kind): ModelKindChoice[] => {
  const spec = KINDS[kind]
  if (spec.key === 'sign-in') return []
  const hosted = spec.address !== undefined
  return [{ kind, label: spec.label, flow: hosted ? 'key' : 'local', ...(spec.address === undefined ? {} : { address: spec.address }), key: spec.key === 'required' ? 'required' : 'optional' }]
})

const wordsOf = (reason: string): string => (FAILURE_KINDS as readonly string[]).includes(reason) ? FAILURE_WORDS[reason as FailureKind] : ''

export interface ModelsInput {
  /** The rows of the registry that answer `LLM_0_1`, in the person's order. */
  readonly group: readonly Pick<IntegrationEntry, 'id' | 'state'>[]
  readonly connections: readonly ConnectionView[]
  /** What each connection offers of the choice, by id (`ModelService.choices`); a connection with no entry offers its models with no effort and nothing chosen. */
  readonly choices?: ReadonlyMap<string, ChoiceView>
  readonly claude: ClaudeCodeView | undefined
  readonly usage: (id: string) => CallUsage | undefined
  readonly isPrivate: boolean
  readonly canSignIn: boolean
  readonly canClaude: boolean
  readonly fallbackToPerRequest: boolean
  readonly keysPersist: boolean
}

/** The start of the day `now` falls in, on this computer's clock: what "today" counts calls from. */
export function startOfDay (now: number): number {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}

/** The rows of the registry that answer `LLM_0_1`, in the person's order. */
export const modelGroupOf = (entries: readonly IntegrationEntry[]): IntegrationEntry[] => entriesOf(entries, 'network-node', MODEL_CODE)

/** The part of a connection's choice the row states: its models are the row's own. */
const choiceOf = ({ models: _models, ...choice }: ChoiceView): Omit<ChoiceView, 'models'> => choice

export function modelsList (input: ModelsInput): ModelsList {
  const connected = input.claude?.connected === true
  const byRow = new Map<string, () => Omit<ModelRowView, 'on' | 'position'>>()
  for (const connection of input.connections) {
    const offered = input.choices?.get(connection.id) ?? choiceView(connection.models.map(({ id, name }) => ({ id, name, description: '', effortLevels: [] })), connection.models[0]?.id ?? '', {})
    byRow.set(rowIdOf(connection.id), () => ({
      id: connection.id,
      kind: connection.kind,
      ...markOfKind(connection.kind),
      kindLabel: KINDS[connection.kind].label,
      name: connection.name,
      billing: connection.billing,
      local: connection.local,
      models: offered.models,
      choice: choiceOf(offered),
      state: connection.state,
      reason: connection.reason,
      words: wordsOf(connection.reason),
      ...(connection.since === undefined ? {} : { since: connection.since }),
      // Only a plan that is spent is left alone until this time; a connection paid per request is asked on every call.
      ...(connection.retryAt === undefined || connection.billing !== 'subscription' ? {} : { retryAt: connection.retryAt }),
      calls: input.usage(connection.id)?.calls ?? 0,
      inputTokens: input.usage(connection.id)?.inputTokens ?? 0,
      outputTokens: input.usage(connection.id)?.outputTokens ?? 0
    }))
  }
  const claude = input.claude
  if (claude !== undefined && connected) {
    const list = claude.modelList
    const offered = choiceView(list.models.map((model) => ({ id: model.entry.id, name: model.entry.name, description: model.description, effortLevels: model.effortLevels })), list.defaultId, claude.choice)
    byRow.set(claude.rowId, () => ({
      id: CLAUDE_CODE_ID,
      kind: 'claude-code',
      ...markOfKind('claude-code'),
      kindLabel: 'Your Claude Code',
      name: 'Claude Code',
      billing: 'subscription',
      local: true,
      models: offered.models,
      choice: choiceOf(offered),
      state: claude.state,
      reason: claude.reason,
      words: wordsOf(claude.reason),
      ...(claude.since === undefined ? {} : { since: claude.since }),
      ...(claude.retryAt === undefined ? {} : { retryAt: claude.retryAt }),
      calls: input.usage(CLAUDE_CODE_ID)?.calls ?? 0,
      inputTokens: input.usage(CLAUDE_CODE_ID)?.inputTokens ?? 0,
      outputTokens: input.usage(CLAUDE_CODE_ID)?.outputTokens ?? 0,
      program: { version: claude.lastCheck?.version ?? '', plan: claude.lastCheck?.plan ?? '', modelsFrom: list.source, modelsFallback: list.why }
    }))
  }
  const rows: ModelRowView[] = []
  let others = 0
  input.group.forEach((entry, at) => {
    const made = byRow.get(entry.id)
    if (made === undefined) { others += 1; return }
    byRow.delete(entry.id)
    rows.push({ ...made(), on: entry.state !== 'off', position: at + 1 })
  })
  // A connection whose row is not in the registry yet is listed after the rows that are, unplaced.
  for (const made of byRow.values()) rows.push({ ...made(), on: true, position: rows.length + others + 1 })
  return {
    isPrivate: input.isPrivate,
    rows,
    others,
    kinds: KIND_CHOICES,
    canSignIn: input.canSignIn,
    canClaude: input.canClaude,
    claudeConnected: connected,
    full: input.connections.length >= MAX_CONNECTIONS,
    fallbackToPerRequest: input.fallbackToPerRequest,
    keysPersist: input.keysPersist
  }
}
