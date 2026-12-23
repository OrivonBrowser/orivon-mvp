// What the tools that send a folder of the workspace share: what their calls ask (read from the code's own definition), and one call of the code through
// its handle, counted and put in words when it is refused. The model sends no byte of the folder; the tool makes the calls.
import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { AgentMode, CodeHandle } from '../../../../contracts/index.js'
import { agentFloor } from '../../../../standards/floors.js'
import type { AgentFloor } from '../../../../standards/floors.js'
import type { FunctionSpec, StandardModule } from '../../../../standards/module-format.js'
import { hasOwnSheet } from '../../../../standards/own-sheet.js'
import type { ToolAsks } from '../modes.js'
import { refusalOf, refusedByMode, saidOf } from './results.js'
import type { CallOutcome } from './results.js'
import { failed } from './site-folder.js'
import type { Ended, FolderWords } from './site-folder.js'

const FLOORS: readonly AgentFloor[] = ['free', 'gate', 'own-sheet', 'each-call']
const REACH = ['none', 'local', 'network', 'account']
const widest = <T>(values: readonly T[], order: readonly T[]): T => values.reduce((most, each) => order.indexOf(each) > order.indexOf(most) ? each : most)

/** What the calls `fns` of `module` ask: the strictest floor and the widest effect among them. `asked` is said of them in the modes that ask. */
export function asksOfFolder (module: StandardModule, fns: readonly string[], base: string, asked: string): ToolAsks {
  const specs = fns.flatMap((fn) => Object.hasOwn(module.functions, fn) ? [module.functions[fn] as FunctionSpec] : [])
  const floors = specs.map((spec) => agentFloor(module.groups[spec.group]?.section ?? 'write', spec.effect, hasOwnSheet(module, spec.group)))
  return { floor: widest(['gate', ...floors], FLOORS), effect: widest(['local', ...specs.map((spec) => spec.effect)], REACH), base, asked }
}

/** A reply of the code as an object, or null when it is not one. */
export const replyOf = (value: unknown): Record<string, unknown> | null => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null

/** What the calls of each tool that sends a folder ask, so the host can say it in the mode the agent is in. */
const askedBy = new WeakMap<AgentTool<any>, ToolAsks>()

export const asksOfTool = (tool: AgentTool<any>): ToolAsks | undefined => askedBy.get(tool)

export const rememberAsks = (tool: AgentTool<any>, asks: ToolAsks): void => { askedBy.set(tool, asks) }

export interface FolderCallDeps {
  /** A call of a function of `code` ended this way. */
  readonly counted: (code: string, outcome: CallOutcome) => void
  /** The mode the agent is in now, read when a call is refused to tell the mode's refusal from the person's. */
  readonly mode?: () => Promise<AgentMode>
}

export interface FolderCall {
  readonly handle: CodeHandle
  readonly module: StandardModule
  readonly deps: FolderCallDeps
  readonly asks: ToolAsks
  readonly words: FolderWords
}

export interface FolderCallOptions {
  readonly signal?: AbortSignal | undefined
  /** How a call that resolved is counted; `ok` when not said. */
  readonly outcomeOf?: (value: unknown) => Promise<CallOutcome>
  /** What is said first of a call that rejected `code`; that nothing was done, when not said. */
  readonly lead?: (code: string) => string
}

/** One call of the code through its handle, counted as every call of a code is. A refusal is the browser's code in words, with what was said of it. */
export async function callOfFolder (of: FolderCall, fn: string, args: unknown[], options: FolderCallOptions = {}): Promise<{ readonly value: unknown } | Ended> {
  const { handle, module, deps, asks, words } = of
  if (options.signal?.aborted === true) return failed(`Nothing was ${words.done}: the agent was stopped.`, `not ${words.done}: the agent was stopped`)
  try {
    const value = await (handle[fn] as (...given: unknown[]) => Promise<unknown>)(...args)
    deps.counted(module.code, await options.outcomeOf?.(value) ?? 'ok')
    return { value }
  } catch (error) {
    const refusal = await refusedByMode(error, asks, deps.mode) ?? refusalOf(error)
    deps.counted(module.code, refusal.outcome)
    const code = typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : ''
    const said = code === 'invalid' ? `The browser did not take the folder as ${words.article}.${saidOf(error)}` : refusal.words
    return failed(`${options.lead?.(code) ?? `Nothing was ${words.done}.`} ${said}`, `not ${words.done}: ${refusal.card}`, refusal.declined === true)
  }
}
