// What the built-in agent's two pages say to each other over a BroadcastChannel of their shared session: the hidden page that holds the
// conversations and asks the model, and the panel the person types in. Pure: the parsers take what arrives and return a message or null.
import { AGENT_MODES } from '../../../contracts/index.js'
import type { AgentMode } from '../../../contracts/index.js'
import { CALL_ENDS, MAX_MESSAGE_CHARS, NO_TASKS } from './bounds.js'
import type { ConversationSummary, StoredConversation, TaskCounts, TaskState } from './bounds.js'
import type { Usage } from './store.js'
import type { CheckpointInfo, FileInfo } from './workspace/store.js'

export const CHANNEL = 'orivon-agent'

/** Why an answer could not be given. */
export type FailureCode = 'no-model' | 'busy' | 'full' | 'too-long' | 'provider' | 'unavailable'

export type PanelMessage =
  | { readonly type: 'hello' }
  /** `panel` names the panel that asks, so only that one turns to the conversation it is answered with. */
  | { readonly type: 'open', readonly id: string, readonly panel?: string }
  | { readonly type: 'send', readonly id: string | null, readonly text: string, readonly panel?: string }
  | { readonly type: 'stop' }
  /** The step under way finishes and no next one starts. */
  | { readonly type: 'pause' }
  | { readonly type: 'resume' }
  /** Words for the agent to read at its next step. */
  | { readonly type: 'steer', readonly text: string }
  | { readonly type: 'remove', readonly id: string }
  /** Asks for the workspace's files and checkpoints. */
  | { readonly type: 'workspace' }
  /** Puts the workspace back to checkpoint `seq`; the restore is recorded in the task under way, else in the latest of conversation `id`. */
  | { readonly type: 'restore', readonly seq: number, readonly id: string | null }
  /** Asks for the files, to be saved as a folder. */
  | { readonly type: 'export' }
  /** Asks which mode the person has put the agent in now, to be said as `mode`. */
  | { readonly type: 'mode' }

export interface ExportFile {
  readonly path: string
  readonly text: string
}

export type HostMessage =
  /** The page has just come up: a panel that opened before it says hello again. */
  | { readonly type: 'up' }
  | { readonly type: 'ready', readonly busy: string | null }
  | { readonly type: 'list', readonly conversations: readonly ConversationSummary[], readonly usage: Usage }
  /** `for` names the panel whose `open` or `send` this answers; a change to a conversation carries none. */
  | { readonly type: 'conversation', readonly conversation: StoredConversation, readonly streaming: string, readonly for?: string }
  /** A task took the one place there is, or gave it up without ending: every panel shows its Stop, or stops showing it. */
  | { readonly type: 'busy', readonly id: string | null }
  | { readonly type: 'delta', readonly id: string, readonly text: string }
  | { readonly type: 'done', readonly id: string, readonly stopReason: string }
  /** `for` names the panel whose `send` was not carried out. */
  | { readonly type: 'failed', readonly id: string | null, readonly code: FailureCode, readonly message: string, readonly for?: string }
  | { readonly type: 'notice', readonly text: string }
  | { readonly type: 'workspace', readonly files: readonly FileInfo[], readonly checkpoints: readonly CheckpointInfo[] }
  /** Every file with its text, sent to the panels after one of them asked to save them as a folder. */
  | { readonly type: 'export-files', readonly files: readonly ExportFile[] }
  /** The mode the agent is in as the page read it, after a panel asked, and with `ready`: the panel words what the agent does by it. */
  | { readonly type: 'mode', readonly mode: AgentMode }

const MAX_ID_CHARS = 128

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_CHARS

const asker = (value: unknown): { readonly panel?: string } => isId(value) ? { panel: value } : {}

/** What the panel asked, or null for anything else: the host answers nothing it cannot read. */
export function parsePanelMessage (data: unknown): PanelMessage | null {
  if (!isRecord(data)) return null
  switch (data.type) {
    case 'hello': return { type: 'hello' }
    case 'stop': return { type: 'stop' }
    case 'pause': return { type: 'pause' }
    case 'resume': return { type: 'resume' }
    case 'steer': return typeof data.text === 'string' && data.text.trim() !== '' && data.text.length <= MAX_MESSAGE_CHARS ? { type: 'steer', text: data.text } : null
    case 'open': return isId(data.id) ? { type: 'open', id: data.id, ...asker(data.panel) } : null
    case 'remove': return isId(data.id) ? { type: 'remove', id: data.id } : null
    case 'workspace': return { type: 'workspace' }
    case 'export': return { type: 'export' }
    case 'mode': return { type: 'mode' }
    case 'restore':
      if (typeof data.seq !== 'number' || !Number.isSafeInteger(data.seq) || data.seq < 0) return null
      if (data.id !== null && !isId(data.id)) return null
      return { type: 'restore', seq: data.seq, id: data.id }
    case 'send':
      if (typeof data.text !== 'string' || data.text.trim() === '' || data.text.length > MAX_MESSAGE_CHARS) return null
      if (data.id !== null && !isId(data.id)) return null
      return { type: 'send', id: data.id, text: data.text, ...asker(data.panel) }
    default: return null
  }
}

const isSummary = (value: unknown): value is ConversationSummary =>
  isRecord(value) && typeof value.id === 'string' && typeof value.title === 'string' && typeof value.updatedAt === 'number' && typeof value.messages === 'number'

const STATES: readonly string[] = ['running', 'paused', 'done', 'stopped', 'step-limit', 'token-limit', 'failed']

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const isPlanStep = (value: unknown): boolean => isRecord(value) && typeof value.code === 'string' && typeof value.fn === 'string'

const isCall = (value: unknown): boolean =>
  isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string' && typeof value.summary === 'string' && (CALL_ENDS as readonly unknown[]).includes(value.outcome) &&
  (value.plan === undefined || (Array.isArray(value.plan) && value.plan.every(isPlanStep)))

const isStep = (value: unknown): boolean => {
  if (!isRecord(value) || typeof value.text !== 'string') return false
  if (value.kind === 'steer' || value.kind === 'restore') return true
  return value.kind === 'model' && typeof value.tokens === 'number' && Array.isArray(value.calls) && value.calls.every(isCall) &&
    (value.thinking === undefined || typeof value.thinking === 'string') && (value.thoughtUnshared === undefined || value.thoughtUnshared === true)
}

const isTask = (value: unknown): value is { readonly state: TaskState } =>
  isRecord(value) && typeof value.id === 'string' && typeof value.after === 'number' && STATES.includes(value.state as string) && typeof value.startedAt === 'number' &&
  typeof value.tokens === 'number' && Array.isArray(value.steps) && value.steps.every(isStep) && (value.compacted === undefined || isCount(value.compacted)) &&
  (value.error === undefined || typeof value.error === 'string') && (value.modes === undefined || isRecord(value.modes))

const isConversation = (value: unknown): value is StoredConversation =>
  isRecord(value) && typeof value.id === 'string' && typeof value.title === 'string' && typeof value.createdAt === 'number' &&
  typeof value.updatedAt === 'number' && Array.isArray(value.messages) &&
  value.messages.every((message) => isRecord(message) && (message.role === 'user' || message.role === 'assistant') && typeof message.text === 'string') &&
  (value.tasks === undefined || (Array.isArray(value.tasks) && value.tasks.every(isTask)))

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((each) => typeof each === 'string')

const isFile = (value: unknown): value is FileInfo => isRecord(value) && typeof value.path === 'string' && isCount(value.bytes)

const isCheckpoint = (value: unknown): value is CheckpointInfo =>
  isRecord(value) && isCount(value.seq) && (value.kind === 'step' || value.kind === 'restore') && typeof value.task === 'string' && isCount(value.step) &&
  typeof value.note === 'string' && typeof value.at === 'number' && isCount(value.added) && isCount(value.changed) && isCount(value.removed) &&
  isRecord(value.paths) && isStrings(value.paths.added) && isStrings(value.paths.changed) && isStrings(value.paths.removed) &&
  isRecord(value.effect) && isCount(value.effect.removed) && isCount(value.effect.restored) && isCount(value.effect.reverted)

const isExportFile = (value: unknown): value is ExportFile => isRecord(value) && typeof value.path === 'string' && typeof value.text === 'string'

const COUNTS: readonly (keyof TaskCounts)[] = ['done', 'stopped', 'paused', 'stepLimit', 'tokenLimit', 'failed', 'running', 'steps', 'tokens']

function countsOf (value: unknown): TaskCounts | null {
  if (!isRecord(value) || !COUNTS.every((field) => typeof value[field] === 'number')) return null
  return Object.fromEntries(COUNTS.map((field) => [field, value[field]])) as unknown as TaskCounts
}

const FAILURES: readonly string[] = ['no-model', 'busy', 'full', 'too-long', 'provider', 'unavailable']

/** What the hidden page said, or null for anything else. */
export function parseHostMessage (data: unknown): HostMessage | null {
  if (!isRecord(data)) return null
  switch (data.type) {
    case 'up': return { type: 'up' }
    case 'ready': return { type: 'ready', busy: typeof data.busy === 'string' ? data.busy : null }
    case 'busy': return { type: 'busy', id: typeof data.id === 'string' ? data.id : null }
    case 'list': {
      const usage = data.usage
      if (!Array.isArray(data.conversations) || !data.conversations.every(isSummary) || !isRecord(usage)) return null
      const tasks = usage.tasks === undefined ? NO_TASKS : countsOf(usage.tasks)
      if (typeof usage.conversations !== 'number' || typeof usage.bytes !== 'number' || tasks === null) return null
      return { type: 'list', conversations: data.conversations, usage: { conversations: usage.conversations, bytes: usage.bytes, tasks } }
    }
    case 'conversation':
      return isConversation(data.conversation) ? { type: 'conversation', conversation: data.conversation, streaming: typeof data.streaming === 'string' ? data.streaming : '', ...(isId(data.for) ? { for: data.for } : {}) } : null
    case 'delta': return typeof data.id === 'string' && typeof data.text === 'string' ? { type: 'delta', id: data.id, text: data.text } : null
    case 'done': return typeof data.id === 'string' && typeof data.stopReason === 'string' ? { type: 'done', id: data.id, stopReason: data.stopReason } : null
    case 'failed':
      if (typeof data.code !== 'string' || !FAILURES.includes(data.code) || typeof data.message !== 'string') return null
      return { type: 'failed', id: typeof data.id === 'string' ? data.id : null, code: data.code as FailureCode, message: data.message, ...(isId(data.for) ? { for: data.for } : {}) }
    case 'notice': return typeof data.text === 'string' ? { type: 'notice', text: data.text } : null
    case 'workspace':
      return Array.isArray(data.files) && data.files.every(isFile) && Array.isArray(data.checkpoints) && data.checkpoints.every(isCheckpoint) ? { type: 'workspace', files: data.files, checkpoints: data.checkpoints } : null
    case 'mode': return typeof data.mode === 'string' && (AGENT_MODES as readonly string[]).includes(data.mode) ? { type: 'mode', mode: data.mode as AgentMode } : null
    case 'export-files': return Array.isArray(data.files) && data.files.every(isExportFile) ? { type: 'export-files', files: data.files.map(({ path, text }) => ({ path, text })) } : null
    default: return null
  }
}
