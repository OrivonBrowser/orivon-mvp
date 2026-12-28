// The agent's own tools: list, read, write, edit and search the files of its workspace. They touch the workspace and nothing else: no code is
// called, no file of the person is opened, no network is reached. Every result is text the loop hands the model through `wrapUntrusted`, because a
// file may hold words the agent read from outside. A refusal says in words what to change, and a refused call changes nothing.
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import { MAX_CALL_ARGUMENT_CHARS } from './bounds.js'
import { replaceOnce } from './edit.js'
import { checkPath } from './paths.js'
import { listFiles, readRange } from './read.js'
import { searchFiles } from './search.js'
import type { StepKey } from './checkpoints.js'
import type { ToolName, WorkspaceStore } from './store.js'

/** The task the calls belong to, and the step of it they are made in (counted from 1; read at each call, because the loop moves on). */
export interface ToolScope {
  readonly task: string
  /** The first words of what the task was asked. */
  readonly note: string
  readonly step: () => number
}

interface Done {
  readonly ok: boolean
  readonly words: string
}

const reply = (done: Done): AgentToolResult<undefined> => ({ content: [{ type: 'text', text: done.words }], details: undefined, ...(done.ok ? {} : { isError: true }) })

const TEXT = { type: 'string' } as const

const stripSlashes = (folder: string): string => folder.replace(/\/+$/, '')

export function createWorkspaceTools (store: WorkspaceStore, scope: ToolScope): AgentTool<any>[] {
  const key = (): StepKey => ({ task: scope.task, step: scope.step(), note: scope.note })

  /** Runs one call, counts its outcome for the report, and answers a failure of the store in words, never as a stack. */
  async function run (tool: ToolName, call: () => Promise<Done>): Promise<AgentToolResult<undefined>> {
    let done: Done
    try {
      done = await call()
    } catch {
      done = { ok: false, words: 'The workspace could not be reached just now. Try the call again.' }
    }
    await store.count(tool, done.ok ? 'ok' : 'error').catch(() => {})
    return reply(done)
  }

  const missing = (path: string): Done => ({ ok: false, words: `There is no file ${path}. List the files to see what the workspace holds.` })

  return [
    {
      name: 'list_files',
      label: 'List files',
      description: 'List the files of your workspace with their sizes, or only those in one folder. The workspace is yours alone: files you write persist across steps and tasks, and nothing in it is the person\'s own files.',
      parameters: { type: 'object', properties: { folder: { ...TEXT, description: 'A folder such as site/css. Leave out to list everything.' } } },
      execute: async (_id, params: { folder?: string }) => await run('list_files', async () => {
        const folder = params.folder === undefined ? '' : stripSlashes(params.folder)
        if (folder !== '') {
          const checked = checkPath(folder)
          if (!checked.ok) return { ok: false, words: checked.words }
          return { ok: true, words: listFiles(await store.files(), checked.path) }
        }
        return { ok: true, words: listFiles(await store.files(), undefined) }
      })
    },
    {
      name: 'read_file',
      label: 'Read a file',
      description: 'Read lines of one file of your workspace. It shows at most about 24000 bytes and says where to go on from.',
      parameters: {
        type: 'object',
        properties: {
          path: { ...TEXT, description: 'A path such as site/index.html: relative, with / between names.' },
          from_line: { type: 'integer', description: 'The first line to show; the first line is 1. Default 1.' },
          lines: { type: 'integer', description: 'How many lines to show, at most 1000. Default 500.' }
        },
        required: ['path']
      },
      execute: async (_id, params: { path: string, from_line?: number, lines?: number }) => await run('read_file', async () => {
        const checked = checkPath(params.path)
        if (!checked.ok) return { ok: false, words: checked.words }
        const text = await store.read(checked.path)
        return text === undefined ? missing(checked.path) : readRange(checked.path, text, params.from_line, params.lines)
      })
    },
    {
      name: 'write_file',
      label: 'Write a file',
      description: `Create a file in your workspace, or replace one with the whole text given. One call carries at most ${String(MAX_CALL_ARGUMENT_CHARS)} characters of arguments, so write a longer file in parts: the first part here, ending in a line of your own to mark the place, then each next part with edit_file over that line. To change part of a file, use edit_file. A person can restore the workspace to before this step.`,
      parameters: {
        type: 'object',
        properties: {
          path: { ...TEXT, description: 'A path such as site/index.html: relative, with / between names, at most 6 names deep.' },
          content: { ...TEXT, description: 'The whole text of the file.' }
        },
        required: ['path', 'content']
      },
      execute: async (_id, params: { path: string, content: string }) => await run('write_file', async () => {
        const checked = checkPath(params.path)
        if (!checked.ok) return { ok: false, words: checked.words }
        const result = await store.change(checked.path, () => ({ ok: true, text: params.content }), key())
        if (!result.ok) return { ok: false, words: `Nothing was written. ${result.words}` }
        if (!result.changed) return { ok: true, words: `${checked.path} already holds this text, so nothing changed.` }
        return { ok: true, words: `${result.created ? 'Created' : 'Replaced'} ${checked.path} (${String(result.bytes)} bytes).` }
      })
    },
    {
      name: 'edit_file',
      label: 'Edit a file',
      description: 'Replace one exact span of text in a file of your workspace. The span must occur exactly once, spaces and line breaks included; if it occurs more than once, nothing changes and you are told how many times.',
      parameters: {
        type: 'object',
        properties: {
          path: { ...TEXT, description: 'The file to change.' },
          old_text: { ...TEXT, description: 'The exact text to replace. Not a pattern.' },
          new_text: { ...TEXT, description: 'The text to put in its place; may be empty to delete the span.' }
        },
        required: ['path', 'old_text', 'new_text']
      },
      execute: async (_id, params: { path: string, old_text: string, new_text: string }) => await run('edit_file', async () => {
        const checked = checkPath(params.path)
        if (!checked.ok) return { ok: false, words: checked.words }
        const result = await store.change(checked.path, (current) => {
          if (current === undefined) return { ok: false, words: missing(checked.path).words }
          const edited = replaceOnce(current, params.old_text, params.new_text)
          return edited.ok ? edited : { ok: false, words: edited.words }
        }, key())
        if (!result.ok) return { ok: false, words: result.reason === 'refused' ? result.words : `Nothing was changed. ${result.words}` }
        return { ok: true, words: `Edited ${checked.path} (${String(result.bytes)} bytes).` }
      })
    },
    {
      name: 'search_files',
      label: 'Search files',
      description: 'Search every file of your workspace for text. By default the pattern is text to find as it stands; with regex true it is a regular expression of a simple kind (no backreference, no look-ahead, no repeat inside a repeat, at most six repeats).',
      parameters: {
        type: 'object',
        properties: {
          pattern: { ...TEXT, description: 'The text, or the regular expression, to find in a line.' },
          regex: { type: 'boolean', description: 'True when the pattern is a regular expression. Default false.' },
          ignore_case: { type: 'boolean', description: 'True to ignore letter case. Default false.' }
        },
        required: ['pattern']
      },
      execute: async (_id, params: { pattern: string, regex?: boolean, ignore_case?: boolean }) => await run('search_files', async () =>
        searchFiles(await store.readAll(), { pattern: params.pattern, regex: params.regex === true, ignoreCase: params.ignore_case === true, now: Date.now }))
    }
  ]
}
