// The tools made from a code the person allowed: one for each function of a group they granted, built from the code's module and never written by
// hand. A call is checked against the function's shape before anything is sent, goes through the code's handle, and ends as words for the model (the
// loop hands them over through `wrapUntrusted`, request.ts) and words for the person's card. Nothing here decides what needs the person's yes: the
// browser does, when the call is made.
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import type { AgentMode, CodeHandle } from '../../../../contracts/index.js'
import { checkArgs } from '../../../../standards/call-shape.js'
import { agentFloor } from '../../../../standards/floors.js'
import { isStreamResult } from '../../../../standards/module-format.js'
import type { FunctionSpec, GroupSpec, StandardModule } from '../../../../standards/module-format.js'
import { hasOwnSheet } from '../../../../standards/own-sheet.js'
import { BASE_CHARS, toolWords } from '../modes.js'
import type { ToolAsks } from '../modes.js'
import { MAX_TOOL_DESCRIPTION_CHARS } from '../request.js'
import { toolNameOf } from './names.js'
import { argsFrom, parametersOf } from './schema.js'
import { isDeclined } from './declines.js'
import { CHECK_SENT_BACK_CARD, REFUSED_CARD, refusalOf, refusedByMode, resultText, sentBackByAuto } from './results.js'
import type { CallCard, CallOutcome } from './results.js'

export interface CodeToolsDeps {
  /** A call of `code` ended this way. */
  readonly counted: (code: string, outcome: CallOutcome) => void
  /** Functions that get no tool of their own, since another tool makes their calls. */
  readonly skip?: readonly string[]
  /** The mode the agent is in now, read when a call is refused to tell the mode's refusal from the person's; without it a refusal is the person's. */
  readonly mode?: () => Promise<AgentMode>
}

export interface CodeTools {
  readonly tools: AgentTool<any>[]
  /** What the calls of each tool whose calls ask something ask, by the tool's name: the mode decides which of them it does. */
  readonly asks: ReadonlyMap<string, ToolAsks>
  /** The functions of the handle that got no tool: a stream, a name or a schema that does not fit, a function the module does not define. */
  readonly left: readonly string[]
}

const answered = (text: string, card: string, isError: boolean, declined = false): AgentToolResult<CallCard> =>
  ({ content: [{ type: 'text', text }], details: { card, ...(declined ? { declined: true as const } : {}) }, ...(isError ? { isError: true } : {}) })

/** What the tool says to the model about a function, before the line about what a call of it asks: the group's words and the module's. */
const describeFunction = (module: StandardModule, fn: string, group: GroupSpec, room: number): string => `${fn} of ${module.code}: ${group.words}. ${module.description}`.slice(0, room)

/** The shape check of the arguments the model named, as the one reason it is told when they do not fit, or null when they fit. */
function whyNotSent (spec: FunctionSpec, given: unknown): { readonly reason: string, readonly args?: undefined } | { readonly reason?: undefined, readonly args: unknown[] } {
  const made = argsFrom(spec, given)
  if (!made.ok) return { reason: made.reason }
  const checked = checkArgs(spec, made.args)
  return checked.ok ? { args: made.args } : { reason: checked.reason }
}

const notSent = (reason: string): string => `Nothing was sent. ${reason}.`

/** The tools for the functions of `handle`, which holds the functions of the groups the person granted. */
export function toolsOfCode (handle: CodeHandle, module: StandardModule, deps: CodeToolsDeps): CodeTools {
  const tools: AgentTool<any>[] = []
  const left: string[] = []
  const asked = new Map<string, ToolAsks>()
  for (const fn of Object.keys(handle)) {
    const call = handle[fn]
    if (typeof call !== 'function' || deps.skip?.includes(fn) === true) continue
    const spec = Object.hasOwn(module.functions, fn) ? module.functions[fn] : undefined
    const group = spec === undefined ? undefined : Object.hasOwn(module.groups, spec.group) ? module.groups[spec.group] : undefined
    const name = toolNameOf(module.code, fn)
    const parameters = spec === undefined ? null : parametersOf(spec)
    if (spec === undefined || group === undefined || name === null || parameters === null || isStreamResult(spec.result)) {
      left.push(`${module.code}.${fn}`)
      continue
    }
    const count = (outcome: CallOutcome): void => { deps.counted(module.code, outcome) }
    const floor = agentFloor(group.section, spec.effect, hasOwnSheet(module, spec.group))
    // A tool whose calls ask something is described in the mode the agent is in at each request (../modes.ts); this is its description in Manual, the browser's default.
    const asks: ToolAsks | undefined = floor === 'free' ? undefined : { floor, effect: spec.effect, base: describeFunction(module, fn, group, BASE_CHARS) }
    if (asks !== undefined) asked.set(name, asks)
    tools.push({
      name,
      label: `${module.code} ${fn}`,
      description: asks === undefined ? describeFunction(module, fn, group, MAX_TOOL_DESCRIPTION_CHARS) : toolWords('manual', asks),
      parameters: parameters as never,
      // The arguments are checked as the model wrote them, before the loop fits them to the schema, so a near miss is refused in the shape language's words and never reshaped.
      prepareArguments: (given) => {
        const checked = whyNotSent(spec, given)
        if (checked.reason !== undefined) { count('invalid'); throw new Error(notSent(checked.reason)) }
        return given as never
      },
      execute: async (_id, given, signal) => {
        const checked = whyNotSent(spec, given)
        if (checked.reason !== undefined) { count('invalid'); return answered(notSent(checked.reason), `not sent: ${checked.reason}`, true) }
        if (signal?.aborted === true) return answered('The call was not made: the agent was stopped.', 'not made: the agent was stopped', true)
        try {
          const value = await call(...checked.args)
          // The model is told the answer the provider gave, word for word; only the person's card and the report read it as their no.
          if (isDeclined(module.code, fn, value)) {
            // In Auto the check's answer to the agent is the mode's: nobody was asked, so the card and the report do not read it as the person's no.
            if (await sentBackByAuto(value, deps.mode)) {
              count('denied')
              return answered(resultText(value), CHECK_SENT_BACK_CARD, true)
            }
            count('declined')
            return answered(resultText(value), REFUSED_CARD, false, true)
          }
          count('ok')
          return answered(resultText(value), '', false)
        } catch (error) {
          const refusal = await refusedByMode(error, asks, deps.mode) ?? refusalOf(error)
          count(refusal.outcome)
          return answered(refusal.words, refusal.card, true, refusal.declined === true)
        }
      }
    })
  }
  return { tools, left, asks: asked }
}
