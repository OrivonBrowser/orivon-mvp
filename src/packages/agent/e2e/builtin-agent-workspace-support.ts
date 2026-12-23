// What the specs of the built-in agent's workspace share: the scripts that make it write, edit and search three files, the Files view of the panel
// read back through the page, and the first run that has files in the workspace.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { say } from './builtin-agent-support.js'
import { cardIn, finalStep, queueScripts, startAgent } from './builtin-agent-task-support.js'
import type { Script } from './builtin-agent-task-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'

export const INDEX_FIRST = '<h1>Hello</h1>\n<p>First draft.</p>\n'
export const INDEX_SECOND = '<h1>Hello</h1>\n<p>Second draft.</p>\n'
export const STYLE = 'h1 { color: navy; }\n'
export const NOTES = 'notes\nline two\n'
export const PROMPT = 'Build a small page'

const USAGE = { inputTokens: 100, outputTokens: 10 }
const call = (id: string, name: string, args: Record<string, unknown>): Record<string, unknown> => ({ toolCall: { id, name, arguments: JSON.stringify(args) } })

/** Step one writes three files, step two lists them, reads one that is not there, edits one and searches them all, step three ends the task. */
export const workScripts = (): Script[] => [
  { steps: [{ text: 'Writing the files.' }, call('w1', 'write_file', { path: 'index.html', content: INDEX_FIRST }), call('w2', 'write_file', { path: 'style.css', content: STYLE }), call('w3', 'write_file', { path: 'notes.txt', content: NOTES })], stop: 'tool', usage: USAGE },
  { steps: [{ text: 'Changing the draft.' }, call('l1', 'list_files', {}), call('r1', 'read_file', { path: 'missing.txt' }), call('e1', 'edit_file', { path: 'index.html', old_text: 'First draft.', new_text: 'Second draft.' }), call('s1', 'search_files', { pattern: 'draft' })], stop: 'tool', usage: USAGE },
  finalStep('The files are written.')
]

/** A step that writes one more file and then waits `wait` milliseconds before it ends, so a task can be reached while it is under way. */
export const slowWrite = (wait: number): Script =>
  ({ steps: [{ text: 'Adding a file.' }, call('x1', 'write_file', { path: 'extra.txt', content: 'extra\n' }), { wait }], stop: 'tool', usage: USAGE })

export interface FileRow { readonly path: string, readonly size: string }
export interface PointRow { readonly seq: string, readonly kind: string, readonly title: string, readonly changes: string, readonly question: string }

/** The files the Files view lists, sorted by path. */
export const filesOf = async (panel: Page): Promise<FileRow[]> =>
  (await panel.locator('#file-list .file').evaluateAll((items) => items.map((item) => ({ path: item.querySelector('.file-path')?.textContent ?? '', size: item.querySelector('.file-size')?.textContent ?? '' })))).sort((a, b) => a.path.localeCompare(b.path))

/** The checkpoints the Files view lists, newest first. */
export const pointsOf = async (panel: Page): Promise<PointRow[]> =>
  await panel.locator('#checkpoints .checkpoint').evaluateAll((items) => items.map((item) => ({
    seq: (item as HTMLElement).dataset.seq ?? '',
    kind: (item as HTMLElement).dataset.kind ?? '',
    title: item.querySelector('.checkpoint-title')?.textContent ?? '',
    changes: item.querySelector('.checkpoint-changes')?.textContent ?? '',
    question: item.querySelector('.question')?.textContent ?? ''
  })))

/** Shows the Files view, and waits until it lists `count` files. */
export async function openFiles (panel: Page, count: number): Promise<void> {
  if (!(await panel.locator('#files').isVisible())) await panel.locator('#workspace').click()
  if (!(await waitFor(async () => await panel.locator('#file-list .file').count() === count, 20_000))) throw new Error(`the Files view did not list ${String(count)} files`)
}

/** Goes back to the conversation. */
export async function closeFiles (panel: Page): Promise<void> {
  if (await panel.locator('#files').isVisible()) await panel.locator('#workspace').click()
}

/** With the agent's panel open: has it write, edit and search three files, and waits until the task is done in three steps. */
export async function writeFiles (run: ModelRun, panel: Page): Promise<void> {
  await run.reset()
  await queueScripts(run, workScripts())
  await say(panel, PROMPT)
  if ((await cardIn(panel, 'done'))?.heading !== 'Done in 3 steps') throw new Error('the task did not finish in three steps')
}

/** With AI agents on: opens the agent's panel, has it write the files, and gives the panel. */
export async function startWithFiles (run: ModelRun): Promise<Page> {
  const panel = await startAgent(run)
  await writeFiles(run, panel)
  return panel
}

/** Every file below `folder` with its text, by path, however deep. */
export function treeOf (folder: string, prefix = ''): Record<string, string> {
  const found: Record<string, string> = {}
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) Object.assign(found, treeOf(join(folder, entry.name), `${prefix}${entry.name}/`))
    else found[`${prefix}${entry.name}`] = readFileSync(join(folder, entry.name), 'utf8')
  }
  return found
}
