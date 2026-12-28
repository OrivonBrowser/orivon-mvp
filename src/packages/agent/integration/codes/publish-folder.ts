// The tool that publishes a folder of the workspace to Swarm. The page makes the folder into one ustar archive itself and sends it with the code's own
// calls (uploadBegin, uploadChunk, upload, and uploadStatus while the upload goes on) through the handle `orivonIntegration.use` gave, so every floor and
// the browser's own question apply as they would to a model's calls, and the model never writes or reads a byte of the folder.
import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { CodeHandle } from '../../../../contracts/index.js'
import type { StandardModule } from '../../../../standards/module-format.js'
import type { TypeSpec } from '../../../../standards/type-spec.js'
import { pathProblem, tarLength, tarOf } from '../../../../protocols/tar/site-tar.js'
import { BASE_CHARS, toolWords } from '../modes.js'
import { MAX_WORKSPACE_FILES } from '../workspace/bounds.js'
import { isDeclined } from './declines.js'
import { asksOfFolder, asksOfTool, callOfFolder, rememberAsks, replyOf } from './folder-call.js'
import type { FolderCallDeps } from './folder-call.js'
import { CHECK_SENT_BACK_CARD, REFUSED_CARD, resultText, sentBackByAuto } from './results.js'
import { PUBLISH_WORDS, answered, failed, filesOfWorkspaceFolder, plural, sizeWords } from './site-folder.js'
import type { Ended, FolderLimits, FolderSource } from './site-folder.js'

export const PUBLISH_FOLDER_TOOL = 'publish_folder'
export const PUBLISH_CODE = 'SWARM_0_4'
const BEGIN = 'uploadBegin'
const CHUNK = 'uploadChunk'
const SEND = 'upload'
const STATUS = 'uploadStatus'
/** The calls this tool makes for the model, which get no tool of their own. */
export const UPLOAD_FUNCTIONS: readonly string[] = [BEGIN, CHUNK, SEND, STATUS]

export interface PublishFolderDeps extends FolderCallDeps {
  readonly files: FolderSource
  /** The id an upload is opened under: at most 64 characters, and new each time. */
  readonly newId?: () => string
  /** Smaller bounds than the code's, for a test. */
  readonly limits?: Partial<FolderLimits>
}

const argOf = (module: StandardModule, fn: string, name: string): TypeSpec | undefined =>
  Object.hasOwn(module.functions, fn) ? module.functions[fn]?.args.find((arg) => arg.name === name)?.type : undefined

/** The most the code allows `uploadBegin` to declare and `uploadChunk` to carry, read from its own definition. */
function boundsOf (module: StandardModule): { readonly archiveBytes: number, readonly chunkBytes: number } | null {
  const total = argOf(module, BEGIN, 'totalBytes')
  const chunk = argOf(module, CHUNK, 'bytes')
  return total?.kind === 'integer' && chunk?.kind === 'bytes' ? { archiveBytes: total.max, chunkBytes: chunk.maxBytes } : null
}

/** Said of the calls in Manual and Edit automatically when they ask: the model names them in its plan, since the tool makes them for it. */
export const PUBLISH_ASKED = ' Name those four functions of SWARM_0_4 in the plan you declare first (uploadBegin, uploadChunk, upload, uploadStatus): the person confirms each of those calls.'

/** What the calls of a tool `publishFolderTool` made ask. */
export const publishFolderAsks = asksOfTool

/** What a call that may have left says first, in place of that nothing was published. */
const MAY_HAVE_LEFT = 'The upload may have gone out, so do not take it that nothing was published.'

/** The tool for the handle of the code that defines the upload calls, or null when the person's grant or the code's definition leaves any of them out. */
export function publishFolderTool (handle: CodeHandle, module: StandardModule, deps: PublishFolderDeps): AgentTool<any> | null {
  const bounds = boundsOf(module)
  if (bounds === null || UPLOAD_FUNCTIONS.some((fn) => typeof handle[fn] !== 'function')) return null
  const { chunkBytes } = bounds
  const limits: FolderLimits = { files: deps.limits?.files ?? MAX_WORKSPACE_FILES, carBytes: deps.limits?.carBytes ?? bounds.archiveBytes }
  const newId = deps.newId ?? ((): string => `publish-${crypto.randomUUID()}`)
  const base = 'Publish a folder of your workspace to Swarm, so anyone can reach it by its reference. The browser makes the folder into one archive and sends it with the calls of SWARM_0_4 (uploadBegin, uploadChunk, upload, uploadStatus), so you never write or read the bytes. ' +
    `Give the folder build wrote, such as mysite/dist; with none, the one build output there is. It answers the Swarm reference, its files and its bytes. ` +
    `A folder holds at most ${plural(limits.files, 'file')} and ${sizeWords(limits.carBytes)}. The person is asked before anything is published, and what is published cannot be taken back.`
  const asks = asksOfFolder(module, UPLOAD_FUNCTIONS, base.slice(0, BASE_CHARS), PUBLISH_ASKED)
  const of = { handle, module, deps, asks, words: PUBLISH_WORDS }

  /** What `upload` and `uploadStatus` resolved with, as it is counted: the person's no is theirs, and the check Auto sent back to the agent is the mode's. */
  const outcomeOf = (fn: string) => async (value: unknown) => {
    if (!isDeclined(module.code, fn, value)) return 'ok' as const
    return await sentBackByAuto(value, deps.mode) ? 'denied' as const : 'declined' as const
  }

  /** What the last answer of the upload comes to. */
  async function ended (fn: string, value: unknown, folder: string, files: number, bytes: number): Promise<Ended> {
    const reply = replyOf(value)
    const reference = reply?.['reference']
    if (reply?.['verdict'] === 'ok' && typeof reference === 'string') {
      return {
        ok: true,
        words: `Published ${folder} to Swarm: ${plural(files, 'file')}, ${plural(bytes, 'byte')}. Its Swarm reference is ${reference}, reachable as bzz://${reference}/. What is published cannot be taken back.`,
        card: `published ${plural(files, 'file')}, ${plural(bytes, 'byte')}`
      }
    }
    if (isDeclined(module.code, fn, value)) {
      if (await sentBackByAuto(value, deps.mode)) return failed(resultText(value), CHECK_SENT_BACK_CARD)
      return { ok: true, words: resultText(value), card: REFUSED_CARD, declined: true }
    }
    return failed(`Nothing was published. ${resultText(value)}`, 'not published: the upload was not taken')
  }

  async function publish (given: unknown, signal: AbortSignal | undefined): Promise<Ended> {
    const found = await filesOfWorkspaceFolder(deps.files, given, limits, PUBLISH_WORDS)
    if ('ok' in found) return found
    const { folder, files, bytes } = found
    const problem = files.map((file) => pathProblem(file.path)).find((each) => each !== undefined)
    if (problem !== undefined) return failed(`"${folder}" cannot be published: it has ${problem}. Nothing was published.`, 'not published: a file name')
    const size = tarLength(files.map((file) => file.bytes.length))
    if (size > limits.carBytes) return failed(`"${folder}" comes to ${plural(size, 'byte')} as one upload, more than the ${sizeWords(limits.carBytes)} an upload takes. Nothing was published.`, 'not published: too large')
    const archive = tarOf(files)

    const uploadId = newId()
    const begun = await callOfFolder(of, BEGIN, [uploadId, archive.length], { signal })
    if ('ok' in begun) return begun
    if (replyOf(begun.value)?.['accepted'] !== true) return failed('Nothing was published: the upload was not accepted.', 'not published: the upload was not accepted')
    for (let sent = 0; sent < archive.length; sent += chunkBytes) {
      // A copy, not a view: a view would carry its whole buffer across with it.
      const part = archive.slice(sent, sent + chunkBytes)
      const taken = await callOfFolder(of, CHUNK, [uploadId, part], { signal })
      if ('ok' in taken) return taken
      if (replyOf(taken.value)?.['received'] !== sent + part.length) return failed('Nothing was published: the bytes sent were not counted as they were sent.', 'not published: the upload miscounted')
    }

    let fn = SEND
    let answer = await callOfFolder(of, fn, [uploadId], { signal, outcomeOf: outcomeOf(fn), lead: (code) => code === 'timeout' || code === 'closed' ? MAY_HAVE_LEFT : 'Nothing was published.' })
    // `uploadStatus` waits for the upload to end as long as a call may, so asking again is not a busy loop.
    while (!('ok' in answer) && replyOf(answer.value)?.['verdict'] === 'uploading') {
      fn = STATUS
      answer = await callOfFolder(of, fn, [uploadId], { signal, outcomeOf: outcomeOf(fn), lead: () => MAY_HAVE_LEFT })
    }
    return 'ok' in answer ? answer : await ended(fn, answer.value, folder, files.length, bytes)
  }

  const tool: AgentTool<any> = {
    name: PUBLISH_FOLDER_TOOL,
    label: 'Publish a folder',
    description: toolWords('manual', asks),
    parameters: {
      type: 'object',
      properties: { folder: { type: 'string', description: 'The folder to publish, such as mysite/dist. Leave out for the one build output there is.' } }
    } as never,
    execute: async (_id, params: { folder?: unknown }, signal) => {
      try {
        return answered(await publish(params.folder, signal))
      } catch {
        return answered(failed('The folder could not be published just now. Check with the person before you try again.', 'not published: could not be read'))
      }
    }
  }
  rememberAsks(tool, asks)
  return tool
}
