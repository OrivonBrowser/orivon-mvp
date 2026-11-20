// What the agent may use at the start of a task: for each code it asks to use, the handle `orivonIntegration.use` gives when the person allowed it, and
// the tools made from that. A code the person did not allow gives no handle and no tool; the model is told its name, and the browser's words for each
// group of a code that is off, and nothing about why.
import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { AgentMode, AgentPlanStep, CodeHandle } from '../../contracts/index.js'
import type { StandardModule } from '../../standards/module-format.js'
import type { ToolAsks } from '../modes.js'
import type { CodeCounter } from './counts.js'
import { CHECKED_FUNCTIONS, checkSiteTool } from './check-site.js'
import { KEEP_CODE, keepSiteAsks, keepSiteTool } from './keep-site.js'
import { moduleOf } from './modules.js'
import { toolNameOf } from './names.js'
import { createPlanTool } from './plan-tool.js'
import type { FolderSource } from './site-folder.js'
import { toolsOfCode } from './tools.js'
import { TOOL_CODES } from './uses.js'

/** The members of `window.orivonIntegration` the tools use. */
export interface CodeSurface {
  readonly use: (codes: string[]) => Promise<ReadonlyArray<CodeHandle | null>>
  /** Present only in the host of an AI agent. */
  readonly plan?: (steps: readonly AgentPlanStep[]) => Promise<void>
  /** Present only in the host of an AI agent: the mode the person has put it in, read each time it is needed. */
  readonly mode?: () => Promise<AgentMode>
}

/** A group of a code the agent asks to use that gives it no function now, with the words the code's own definition gives the group. */
export interface OffGroup {
  readonly code: string
  readonly group: string
  readonly words: string
}

export interface CodeAccess {
  /**
   * The tools of the codes allowed now, the codes that are not, each group of those codes that is off (all of a code that is not allowed), and, by tool name,
   * what the calls of each tool that asks something ask, which the mode the agent is in decides.
   */
  readonly tools: () => Promise<{ readonly tools: AgentTool<any>[], readonly notAllowed: readonly string[], readonly off: readonly OffGroup[], readonly asks: ReadonlyMap<string, ToolAsks> }>
}

/** The groups of `module` that `handle` has no function of, in the order the module lists them: the handle holds the functions of the groups the person allowed and no others. */
function groupsOff (module: StandardModule, handle: CodeHandle | null): OffGroup[] {
  const on = new Set<string>()
  if (handle !== null) {
    for (const fn of Object.keys(handle)) {
      const spec = Object.hasOwn(module.functions, fn) ? module.functions[fn] : undefined
      if (spec !== undefined) on.add(spec.group)
    }
  }
  return Object.entries(module.groups).filter(([group]) => !on.has(group)).map(([group, spec]) => ({ code: module.code, group, words: spec.words }))
}

/** `files` is the workspace the tools that keep a site and look at one read; without it the agent has neither. */
export function createCodeAccess (surface: CodeSurface | undefined, counter: CodeCounter, codes: readonly string[] = TOOL_CODES, files?: FolderSource): CodeAccess {
  return {
    tools: async () => {
      if (surface === undefined) return { tools: [], notAllowed: [...codes], off: [], asks: new Map() }
      let handles: ReadonlyArray<CodeHandle | null>
      try {
        handles = await surface.use([...codes])
      } catch {
        return { tools: [], notAllowed: [...codes], off: [], asks: new Map() }
      }
      const tools: AgentTool<any>[] = []
      const asks = new Map<string, ToolAsks>()
      const allowed: string[] = []
      const notAllowed: string[] = []
      const off: OffGroup[] = []
      codes.forEach((code, index) => {
        const handle = handles[index]
        const module = moduleOf(code)
        if (module !== undefined) off.push(...groupsOff(module, handle ?? null))
        if (handle === null || handle === undefined || module === undefined) { notAllowed.push(code); return }
        const made = toolsOfCode(handle, module, { counted: counter.call, ...(surface.mode === undefined ? {} : { mode: surface.mode }) })
        for (const [name, asked] of made.asks) asks.set(name, asked)
        const keep = code === KEEP_CODE && files !== undefined ? keepSiteTool(handle, module, { files, counted: counter.call, ...(surface.mode === undefined ? {} : { mode: surface.mode }) }) : null
        if (keep !== null) {
          made.tools.push(keep)
          const kept = keepSiteAsks(keep)
          if (kept !== undefined) asks.set(keep.name, kept)
        }
        const check = code === KEEP_CODE && files !== undefined ? checkSiteTool(handle, module, { files, counted: counter.call }) : null
        if (check !== null) {
          // One way to look at a site: the calls of the code that the tool makes for the model are not also its own tools.
          const own = new Set(CHECKED_FUNCTIONS.map((fn) => toolNameOf(code, fn)))
          made.tools.splice(0, made.tools.length, ...made.tools.filter((tool) => !own.has(tool.name)), check)
        }
        if (made.tools.length > 0) allowed.push(code)
        tools.push(...made.tools)
      })
      if (tools.length > 0 && surface.plan !== undefined) tools.push(createPlanTool({ plan: surface.plan, codes: allowed, counted: counter.plan, ...(surface.mode === undefined ? {} : { mode: surface.mode }) }))
      return { tools, notAllowed, off, asks }
    }
  }
}
