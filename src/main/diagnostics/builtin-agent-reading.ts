// What a bug report states of the agent that comes with the browser: counts and bytes, never what is in them.
import { FAILURE_ENDS } from '../../packages/agent/integration/bounds.js'
import { TOOL_CODES } from '../../packages/agent/integration/codes/uses.js'

export interface AgentTaskCounts {
  readonly done: number
  readonly stopped: number
  readonly paused: number
  readonly stepLimit: number
  readonly tokenLimit: number
  readonly failed: number
  readonly running: number
  /** Model steps and tokens, over every task the agent keeps. */
  readonly steps: number
  readonly tokens: number
  /**
   * The failed tasks by how the call to the model ended each, as the browser's code for it, or `budget` for the daily budget being spent (every other `limit` is `limit`); an ending
   * no task had is absent, and so is the field when the session says nothing of it. A code and a count, never what was asked or answered.
   */
  readonly failures?: Readonly<Record<string, number>>
}

export interface AgentToolCalls {
  readonly ok: number
  readonly error: number
}

/** What the agent's workspace holds and how its tools were called, as counts: never a path or a word of a file. */
export interface AgentWorkspaceCounts {
  readonly files: number
  readonly bytes: number
  readonly checkpoints: number
  readonly restores: number
  readonly calls: {
    readonly list_files: AgentToolCalls
    readonly read_file: AgentToolCalls
    readonly write_file: AgentToolCalls
    readonly edit_file: AgentToolCalls
    readonly search_files: AgentToolCalls
  }
}

/** How the builds of sites ended and which templates sites were started from, as counts: never the name of a folder or a file, or a word of a site. */
export interface AgentBuildCounts {
  readonly endings: {
    readonly ok: number
    readonly import: number
    readonly source: number
    readonly check: number
    readonly time: number
    readonly files: number
    readonly bytes: number
    readonly refused: number
    readonly failed: number
  }
  readonly templates: { readonly static: number, readonly app: number }
}

/** How the calls of one code ended: `invalid` is a call the agent did not send because its arguments did not fit the function. */
export interface AgentCallOutcomes {
  readonly ok: number
  readonly invalid: number
  readonly denied: number
  readonly failed: number
  /** Calls that resolved with the person's no as their answer (`denied` counts the rejections that say it). */
  readonly declined: number
}

/** How the agent's calls of codes ended, by code, and how its plans ended: counts only, never an argument, a result or a word the agent wrote. */
export interface AgentCodeCounts {
  readonly calls: Readonly<Record<string, AgentCallOutcomes>>
  readonly plans: { readonly allowed: number, readonly declined: number, readonly failed: number }
}

/** How the saves of the workspace as a folder ended, since the browser started. */
export interface AgentExportCounts {
  readonly saved: number
  readonly cancelled: number
  readonly refused: number
  readonly failed: number
}

/** The agent that comes with the browser: whether its files are the ones the build pinned, how much it keeps, and how its tasks ended (counts and bytes, never what is in them). */
export interface BuiltInAgentReading {
  /** `matched`: the files hash to the pinned bundle hash; `mismatch`: they do not, so the host refuses them; `absent`: the build carries none. */
  readonly bundle: 'matched' | 'mismatch' | 'absent'
  readonly bundleHash: string | null
  /** Conversations kept, or null while its session has not said (the agent has not run). */
  readonly conversations: number | null
  readonly storageBytes: number | null
  /** The tasks it keeps, by how they ended, with their steps and tokens; null while its session has not said or says nothing of tasks. */
  readonly tasks: AgentTaskCounts | null
  /** The workspace it keeps; null while its session has not said or says nothing of one. */
  readonly workspace: AgentWorkspaceCounts | null
  /** The sites it built, by how each build ended and by template; null while its session has not said or says nothing of builds. */
  readonly builds: AgentBuildCounts | null
  /** The calls of codes its tools made and the plans it declared; null while its session has not said or says nothing of them. */
  readonly codes: AgentCodeCounts | null
  readonly exports: AgentExportCounts
}

/** Only the endings a task can have, and only those that happened: a reader that put any other key or value in its place is dropped. */
function failuresStated (failures: Readonly<Record<string, number>>): Record<string, number> {
  return Object.fromEntries(FAILURE_ENDS.flatMap((end) => { const count = failures[end]; return typeof count === 'number' && Number.isFinite(count) && count > 0 ? [[end, count]] : [] }))
}

function taskCountsStated ({ done, stopped, paused, stepLimit, tokenLimit, failed, running, steps, tokens, failures }: AgentTaskCounts): AgentTaskCounts {
  return { done, stopped, paused, stepLimit, tokenLimit, failed, running, steps, tokens, ...(failures === undefined ? {} : { failures: failuresStated(failures) }) }
}

const callsStated = ({ ok, error }: AgentToolCalls): AgentToolCalls => ({ ok, error })

function workspaceStated ({ files, bytes, checkpoints, restores, calls }: AgentWorkspaceCounts): AgentWorkspaceCounts {
  return {
    files,
    bytes,
    checkpoints,
    restores,
    calls: { list_files: callsStated(calls.list_files), read_file: callsStated(calls.read_file), write_file: callsStated(calls.write_file), edit_file: callsStated(calls.edit_file), search_files: callsStated(calls.search_files) }
  }
}

function buildsStated ({ endings, templates }: AgentBuildCounts): AgentBuildCounts {
  const { ok, import: imports, source, check, time, files, bytes, refused, failed } = endings
  return { endings: { ok, import: imports, source, check, time, files, bytes, refused, failed }, templates: { static: templates.static, app: templates.app } }
}

/** Only the codes the agent has tools for, each with its five counts: a reader that put any other key or value in its place is dropped. */
function codesStated ({ calls, plans }: AgentCodeCounts): AgentCodeCounts {
  return {
    calls: Object.fromEntries(TOOL_CODES.flatMap((code) => {
      const held = calls[code]
      return held === undefined ? [] : [[code, { ok: held.ok, invalid: held.invalid, denied: held.denied, failed: held.failed, declined: held.declined }]]
    })),
    plans: { allowed: plans.allowed, declined: plans.declined, failed: plans.failed }
  }
}

/** The reading restated field by field, so a reader that knows more cannot put it in a report. */
export function builtInStated ({ bundle, bundleHash, conversations, storageBytes, tasks, workspace, builds, codes, exports }: BuiltInAgentReading): BuiltInAgentReading {
  return {
    bundle,
    bundleHash,
    conversations,
    storageBytes,
    tasks: tasks === null ? null : taskCountsStated(tasks),
    workspace: workspace === null ? null : workspaceStated(workspace),
    builds: builds === null ? null : buildsStated(builds),
    codes: codes === null ? null : codesStated(codes),
    exports: { saved: exports.saved, cancelled: exports.cancelled, refused: exports.refused, failed: exports.failed }
  }
}
