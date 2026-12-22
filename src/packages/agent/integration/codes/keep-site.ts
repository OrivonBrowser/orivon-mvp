// The tool that keeps a folder of the workspace in the IPFS node of this computer. The page turns the folder into a CAR itself and sends it with the
// three calls the code defines (importBegin, importChunk, importEnd) through the handle `orivonIntegration.use` gave, so every floor the browser puts on
// those calls applies as it would to a model's own, and the model never writes or reads a byte of the folder. Nothing here reaches the node another way.
import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { AgentMode, CodeHandle } from '../../../../contracts/index.js'
import { agentFloor } from '../../../../standards/floors.js'
import type { AgentFloor } from '../../../../standards/floors.js'
import type { FunctionSpec, StandardModule } from '../../../../standards/module-format.js'
import type { TypeSpec } from '../../../../standards/type-spec.js'
import { BASE_CHARS, toolWords } from '../modes.js'
import type { ToolAsks } from '../modes.js'
import { MAX_WORKSPACE_FILES } from '../workspace/bounds.js'
import { refusalOf, refusedByMode } from './results.js'
import type { CallOutcome } from './results.js'
import { KEEP_WORDS, answered, carOfWorkspaceFolder, failed, plural, sizeWords } from './site-folder.js'
import type { Ended, FolderLimits, FolderSource } from './site-folder.js'

export const KEEP_SITE_TOOL = 'keep_site'
export const KEEP_CODE = 'IPFS_0_2'
const BEGIN = 'importBegin'
const CHUNK = 'importChunk'
const END = 'importEnd'

export type KeepLimits = FolderLimits

export interface KeepSiteDeps {
  readonly files: FolderSource
  /** A call of a function of `code` ended this way. */
  readonly counted: (code: string, outcome: CallOutcome) => void
  /** The mode the agent is in now, read when a call is refused to tell the mode's refusal from the person's. */
  readonly mode?: () => Promise<AgentMode>
  /** The id an import is opened under: 1 to 64 letters, digits, hyphens or underscores, and new each time. */
  readonly newId?: () => string
  /** Smaller bounds than the code's, for a test. */
  readonly limits?: Partial<KeepLimits>
}

const argOf = (spec: FunctionSpec | undefined, name: string): TypeSpec | undefined => spec?.args.find((arg) => arg.name === name)?.type

/** The most the code allows `importBegin` to declare and `importChunk` to carry, read from its own definition so the page states no number of its own. */
function boundsOf (module: StandardModule): { readonly carBytes: number, readonly chunkBytes: number } | null {
  const total = argOf(Object.hasOwn(module.functions, BEGIN) ? module.functions[BEGIN] : undefined, 'totalBytes')
  const chunk = argOf(Object.hasOwn(module.functions, CHUNK) ? module.functions[CHUNK] : undefined, 'bytes')
  return total?.kind === 'integer' && chunk?.kind === 'bytes' ? { carBytes: total.max, chunkBytes: chunk.maxBytes } : null
}

const FLOORS: readonly AgentFloor[] = ['free', 'gate', 'own-sheet']
const REACH = ['none', 'local', 'network', 'account']
const widest = <T>(values: readonly T[], order: readonly T[]): T => values.reduce((most, each) => order.indexOf(each) > order.indexOf(most) ? each : most)

/** Said of the three calls in Manual and Edit automatically when they ask: the model names them in its plan, since the tool makes them for it. */
export const KEEP_ASKED = ' Name those three functions of IPFS_0_2 in the plan you declare first (importBegin, importChunk, importEnd): the person confirms each of those calls.'

/** What the three calls ask: the strictest floor and the widest effect among them, read from the code's own definition. */
function keepAsks (module: StandardModule, base: string): ToolAsks {
  const specs = [BEGIN, CHUNK, END].flatMap((fn) => Object.hasOwn(module.functions, fn) ? [module.functions[fn] as FunctionSpec] : [])
  const floors = specs.map((spec) => agentFloor(module.groups[spec.group]?.section ?? 'write', spec.effect))
  return { floor: widest(['gate', ...floors], FLOORS), effect: widest(['local', ...specs.map((spec) => spec.effect)], REACH), base, asked: KEEP_ASKED }
}

/** A reply of the code as an object, or null when it is not one. */
const replyOf = (value: unknown): Record<string, unknown> | null => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null

/** What the calls of each tool this file made ask, so the host can say it in the mode the agent is in. */
const askedBy = new WeakMap<AgentTool<any>, ToolAsks>()

/** What the three calls of a tool `keepSiteTool` made ask. */
export const keepSiteAsks = (tool: AgentTool<any>): ToolAsks | undefined => askedBy.get(tool)

/** The tool for the handle of the code that defines the three import calls, or null when the person's grant or the code's definition leaves any of them out. */
export function keepSiteTool (handle: CodeHandle, module: StandardModule, deps: KeepSiteDeps): AgentTool<any> | null {
  const bounds = boundsOf(module)
  if (bounds === null || [BEGIN, CHUNK, END].some((fn) => typeof handle[fn] !== 'function')) return null
  const { chunkBytes: largestPart } = bounds
  const limits: KeepLimits = { files: deps.limits?.files ?? MAX_WORKSPACE_FILES, carBytes: deps.limits?.carBytes ?? bounds.carBytes }
  const newId = deps.newId ?? ((): string => `keep-${crypto.randomUUID()}`)
  const base = `Keep a folder of your workspace on this computer through IPFS, so it can be previewed and published. The browser makes the folder into one IPFS directory itself and sends it with three calls of IPFS_0_2 (importBegin, importChunk, importEnd), so you never write or read the bytes: ` +
    `do not make those calls yourself for a folder you built. Give the folder build wrote, such as mysite/dist; with none, the one build output there is. It answers the folder's content id, its files and its bytes, and nothing of what is in them. ` +
    `A folder holds at most ${plural(limits.files, 'file')} and ${sizeWords(limits.carBytes)}. Nothing is announced to anyone.`
  const asks = keepAsks(module, base.slice(0, BASE_CHARS))

  /** One call of the code through its handle, counted as every call of a code is. A refusal is the browser's code in words, never its message. */
  async function call (fn: string, args: unknown[], signal: AbortSignal | undefined): Promise<{ readonly value: unknown } | Ended> {
    if (signal?.aborted === true) return failed('Nothing was kept: the agent was stopped.', 'not kept: the agent was stopped')
    try {
      const value = await (handle[fn] as (...given: unknown[]) => Promise<unknown>)(...args)
      deps.counted(module.code, 'ok')
      return { value }
    } catch (error) {
      const refusal = await refusedByMode(error, asks, deps.mode) ?? refusalOf(error)
      deps.counted(module.code, refusal.outcome)
      const code = typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : ''
      const words = code === 'invalid' ? 'The browser did not take the folder as an import.' : refusal.words
      return failed(`Nothing was kept. ${words}`, `not kept: ${refusal.card}`, refusal.declined === true)
    }
  }

  async function keep (given: unknown, signal: AbortSignal | undefined): Promise<Ended> {
    const made = await carOfWorkspaceFolder(deps.files, given, limits, KEEP_WORDS)
    if ('ok' in made) return made
    const { folder, files, bytes } = made

    const importId = newId()
    const begun = await call(BEGIN, [importId, made.car.length], signal)
    if ('ok' in begun) return begun
    const granted = replyOf(begun.value)?.['chunkBytes']
    if (typeof granted !== 'number' || !Number.isSafeInteger(granted) || granted < 1) return failed('Nothing was kept: the browser did not say how large a part it takes.', 'not kept: the browser gave no part size')
    const size = Math.min(granted, largestPart)
    for (let sent = 0; sent < made.car.length; sent += size) {
      // A copy, not a view: a view would carry its whole buffer across with it.
      const part = made.car.slice(sent, sent + size)
      const taken = await call(CHUNK, [importId, part], signal)
      if ('ok' in taken) return taken
      if (replyOf(taken.value)?.['received'] !== sent + part.length) return failed('Nothing was kept: the browser did not count the bytes it was sent as they were sent.', 'not kept: the browser miscounted')
    }
    const ended = await call(END, [importId], signal)
    if ('ok' in ended) return ended
    const kept = replyOf(ended.value)
    if (kept?.['cid'] !== made.cid) return failed('The browser kept the folder under another content id than the one it was sent as. Do not publish it.', 'not kept: another content id')
    return {
      ok: true,
      words: `Kept ${folder} on this computer: ${plural(files, 'file')}, ${plural(bytes, 'byte')}. Its content id is ${made.cid}. Nothing was announced to anyone.`,
      card: `kept ${plural(files, 'file')}, ${plural(bytes, 'byte')}`
    }
  }

  const tool: AgentTool<any> = {
    name: KEEP_SITE_TOOL,
    label: 'Keep a site',
    description: toolWords('manual', asks),
    parameters: {
      type: 'object',
      properties: { folder: { type: 'string', description: 'The folder to keep, such as mysite/dist. Leave out for the one build output there is.' } }
    } as never,
    execute: async (_id, params: { folder?: unknown }, signal) => {
      try {
        return answered(await keep(params.folder, signal))
      } catch {
        return answered(failed('The folder could not be kept just now. Nothing was kept; try again.', 'not kept: could not be read'))
      }
    }
  }
  askedBy.set(tool, asks)
  return tool
}
