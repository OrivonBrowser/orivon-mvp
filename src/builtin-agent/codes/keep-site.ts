// The tool that keeps a folder of the workspace in the IPFS node of this computer. The page turns the folder into a CAR itself and sends it with the
// three calls the code defines (importBegin, importChunk, importEnd) through the handle `orivonIntegration.use` gave, so every floor the browser puts on
// those calls applies as it would to a model's own, and the model never writes or reads a byte of the folder. Nothing here reaches the node another way.
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import type { CodeHandle } from '../../contracts/index.js'
import { carOfFolder } from '../../protocols/ipfs/folder-car.js'
import type { FunctionSpec, StandardModule } from '../../standards/module-format.js'
import type { TypeSpec } from '../../standards/type-spec.js'
import { OUTPUT_FOLDER } from '../build/bounds.js'
import { MAX_WORKSPACE_FILES } from '../workspace/bounds.js'
import { checkPath } from '../workspace/paths.js'
import type { WorkspaceStore } from '../workspace/store.js'
import { refusalOf } from './results.js'
import type { CallCard, CallOutcome } from './results.js'

export const KEEP_SITE_TOOL = 'keep_site'
export const KEEP_CODE = 'IPFS_0_2'
const BEGIN = 'importBegin'
const CHUNK = 'importChunk'
const END = 'importEnd'

/** What of the workspace the tool reads: the sizes of the files, and one file's text. */
export type FolderSource = Pick<WorkspaceStore, 'files' | 'read'>

export interface KeepLimits {
  /** Files in the folder. */
  readonly files: number
  /** Bytes of the CAR the folder makes: what `importBegin` declares. */
  readonly carBytes: number
}

export interface KeepSiteDeps {
  readonly files: FolderSource
  /** A call of a function of `code` ended this way. */
  readonly counted: (code: string, outcome: CallOutcome) => void
  /** The id an import is opened under: 1 to 64 letters, digits, hyphens or underscores, and new each time. */
  readonly newId?: () => string
  /** Smaller bounds than the code's, for a test. */
  readonly limits?: Partial<KeepLimits>
}

interface Ended {
  readonly ok: boolean
  readonly words: string
  readonly card: string
  /** The person said no, which the card, the Record and the report read as their no and not as a failure. */
  readonly declined?: true
}

const answered = (ended: Ended): AgentToolResult<CallCard> =>
  ({ content: [{ type: 'text', text: ended.words }], details: { card: ended.card, ...(ended.declined === true ? { declined: true as const } : {}) }, ...(ended.ok ? {} : { isError: true }) })

const failed = (words: string, card: string, declined = false): Ended => ({ ok: false, words, card, ...(declined ? { declined: true as const } : {}) })

/** The most file names a refusal lists. */
const LISTED = 6

const plural = (count: number, word: string): string => `${String(count)} ${word}${count === 1 ? '' : 's'}`

const MIB = 1024 * 1024

const sizeWords = (bytes: number): string => bytes % MIB === 0 ? `${String(bytes / MIB)} MiB` : plural(bytes, 'byte')

const argOf = (spec: FunctionSpec | undefined, name: string): TypeSpec | undefined => spec?.args.find((arg) => arg.name === name)?.type

/** The most the code allows `importBegin` to declare and `importChunk` to carry, read from its own definition so the page states no number of its own. */
function boundsOf (module: StandardModule): { readonly carBytes: number, readonly chunkBytes: number } | null {
  const total = argOf(Object.hasOwn(module.functions, BEGIN) ? module.functions[BEGIN] : undefined, 'totalBytes')
  const chunk = argOf(Object.hasOwn(module.functions, CHUNK) ? module.functions[CHUNK] : undefined, 'bytes')
  return total?.kind === 'integer' && chunk?.kind === 'bytes' ? { carBytes: total.max, chunkBytes: chunk.maxBytes } : null
}

/** Every folder of the workspace that holds a build output (a folder named `dist`, a site's or the workspace's own), by the files it holds. */
function outputsOf (paths: readonly string[]): string[] {
  const found = new Set<string>()
  for (const path of paths) {
    const names = path.split('/')
    const at = names.indexOf(OUTPUT_FOLDER)
    if (at >= 0 && at < names.length - 1) found.add(names.slice(0, at + 1).join('/'))
  }
  return [...found].sort()
}

const listed = (names: readonly string[]): string => names.length > LISTED ? `${names.slice(0, LISTED).join(', ')} and ${String(names.length - LISTED)} more` : names.join(', ')

/** The folder the tool is to keep: the one named, or the one build output there is. */
function folderOf (given: unknown, paths: readonly string[]): { readonly folder: string } | Ended {
  if (given !== undefined && given !== null && given !== '') {
    const checked = checkPath(typeof given === 'string' ? given.replace(/\/+$/, '') : given)
    return checked.ok ? { folder: checked.path } : failed(checked.words, 'not kept: not a folder of the workspace')
  }
  const outputs = outputsOf(paths)
  const [only] = outputs
  if (only !== undefined && outputs.length === 1) return { folder: only }
  return outputs.length === 0
    ? failed(`There is no build output to keep, so name the folder to keep. Build the site first with build, which writes its ${OUTPUT_FOLDER}/ folder.`, 'not kept: no folder named, none built')
    : failed(`More than one folder holds a build output (${listed(outputs)}), so name the one to keep.`, 'not kept: no folder named')
}

/** A reply of the code as an object, or null when it is not one. */
const replyOf = (value: unknown): Record<string, unknown> | null => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null

/** The tool for the handle of the code that defines the three import calls, or null when the person's grant or the code's definition leaves any of them out. */
export function keepSiteTool (handle: CodeHandle, module: StandardModule, deps: KeepSiteDeps): AgentTool<any> | null {
  const bounds = boundsOf(module)
  if (bounds === null || [BEGIN, CHUNK, END].some((fn) => typeof handle[fn] !== 'function')) return null
  const { chunkBytes: largestPart } = bounds
  const limits: KeepLimits = { files: deps.limits?.files ?? MAX_WORKSPACE_FILES, carBytes: deps.limits?.carBytes ?? bounds.carBytes }
  const newId = deps.newId ?? ((): string => `keep-${crypto.randomUUID()}`)

  /** One call of the code through its handle, counted as every call of a code is. A refusal is the browser's code in words, never its message. */
  async function call (fn: string, args: unknown[], signal: AbortSignal | undefined): Promise<{ readonly value: unknown } | Ended> {
    if (signal?.aborted === true) return failed('Nothing was kept: the agent was stopped.', 'not kept: the agent was stopped')
    try {
      const value = await (handle[fn] as (...given: unknown[]) => Promise<unknown>)(...args)
      deps.counted(module.code, 'ok')
      return { value }
    } catch (error) {
      const refusal = refusalOf(error)
      deps.counted(module.code, refusal.outcome)
      const code = typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : ''
      const words = code === 'invalid' ? 'The browser did not take the folder as an import.' : refusal.words
      return failed(`Nothing was kept. ${words}`, `not kept: ${refusal.card}`, refusal.declined === true)
    }
  }

  async function keep (given: unknown, signal: AbortSignal | undefined): Promise<Ended> {
    const held = await deps.files.files()
    const where = folderOf(given, held.map((file) => file.path))
    if ('ok' in where) return where
    const { folder } = where
    const inside = held.filter((file) => file.path.startsWith(`${folder}/`))
    if (inside.length === 0) return failed(`There are no files in "${folder}". Build the site there first, or name the folder that holds it.`, 'not kept: no files there')
    const bytes = inside.reduce((sum, file) => sum + file.bytes, 0)
    if (inside.length > limits.files) return failed(`"${folder}" holds ${plural(inside.length, 'file')}, and a folder is kept with at most ${plural(limits.files, 'file')}. Nothing was kept.`, 'not kept: too many files')
    if (bytes > limits.carBytes) return failed(`"${folder}" holds ${plural(bytes, 'byte')}, more than the ${sizeWords(limits.carBytes)} one import takes. Nothing was kept.`, 'not kept: too large')
    const texts = await Promise.all(inside.map(async (file) => ({ file, text: await deps.files.read(file.path) })))
    const gone = texts.find((each) => each.text === undefined)
    if (gone !== undefined) return failed('A file of the folder changed while it was read. Nothing was kept; try again.', 'not kept: the folder changed')
    const made = await carOfFolder(texts.map(({ file, text }) => ({ path: file.path.slice(folder.length + 1), bytes: new TextEncoder().encode(text) })))
    if (made.car.length > limits.carBytes) return failed(`"${folder}" comes to ${plural(made.car.length, 'byte')} as one import, more than the ${sizeWords(limits.carBytes)} an import takes. Nothing was kept.`, 'not kept: too large')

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
      words: `Kept ${folder} on this computer: ${plural(inside.length, 'file')}, ${plural(bytes, 'byte')}. Its content id is ${made.cid}. Nothing was announced to anyone.`,
      card: `kept ${plural(inside.length, 'file')}, ${plural(bytes, 'byte')}`
    }
  }

  const PLAN_WORDS = ' Name those three functions of IPFS_0_2 in the plan you declare first (importBegin, importChunk, importEnd): the person confirms each of those calls.'
  return {
    name: KEEP_SITE_TOOL,
    label: 'Keep a site',
    description: `Keep a folder of your workspace on this computer through IPFS, so it can be previewed and published. The browser makes the folder into one IPFS directory itself and sends it with three calls of IPFS_0_2 (importBegin, importChunk, importEnd), so you never write or read the bytes: ` +
      `do not make those calls yourself for a folder you built. Give the folder build wrote, such as mysite/dist; with none, the one build output there is. It answers the folder's content id, its files and its bytes, and nothing of what is in them. ` +
      `A folder holds at most ${plural(limits.files, 'file')} and ${sizeWords(limits.carBytes)}. Nothing is announced to anyone.${PLAN_WORDS}`,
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
}
