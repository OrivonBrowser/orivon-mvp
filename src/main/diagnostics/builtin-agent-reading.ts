// What a bug report states of the agent that comes with the browser: counts and bytes, never what is in them.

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
  readonly exports: AgentExportCounts
}

function taskCountsStated ({ done, stopped, paused, stepLimit, tokenLimit, failed, running, steps, tokens }: AgentTaskCounts): AgentTaskCounts {
  return { done, stopped, paused, stepLimit, tokenLimit, failed, running, steps, tokens }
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

/** The reading restated field by field, so a reader that knows more cannot put it in a report. */
export function builtInStated ({ bundle, bundleHash, conversations, storageBytes, tasks, workspace, builds, exports }: BuiltInAgentReading): BuiltInAgentReading {
  return {
    bundle,
    bundleHash,
    conversations,
    storageBytes,
    tasks: tasks === null ? null : taskCountsStated(tasks),
    workspace: workspace === null ? null : workspaceStated(workspace),
    builds: builds === null ? null : buildsStated(builds),
    exports: { saved: exports.saved, cancelled: exports.cancelled, refused: exports.refused, failed: exports.failed }
  }
}
