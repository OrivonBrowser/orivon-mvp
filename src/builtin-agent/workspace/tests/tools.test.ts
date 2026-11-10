import { IDBFactory } from 'fake-indexeddb'
import { validateToolArguments } from '@earendil-works/pi-ai'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { describe, expect, it } from 'vitest'
import { openWorkspaceStore } from '../store.js'
import type { WorkspaceStore } from '../store.js'
import { createWorkspaceTools } from '../tools.js'

interface Run {
  readonly store: WorkspaceStore
  readonly step: { current: number }
  /** Calls a tool the way the loop does: the arguments are validated against the tool's schema first. */
  readonly call: (name: string, args: Record<string, unknown>) => Promise<{ readonly text: string, readonly isError: boolean }>
}

async function begin (): Promise<Run> {
  const store = await openWorkspaceStore(new IDBFactory(), () => 1)
  const step = { current: 1 }
  const tools = createWorkspaceTools(store, { task: 't1', note: 'Build a page', step: () => step.current })
  return {
    store,
    step,
    call: async (name, args) => {
      const tool = tools.find((each: AgentTool<any>) => each.name === name)
      if (tool === undefined) throw new Error(`no tool ${name}`)
      const valid = validateToolArguments(tool, { type: 'toolCall', id: 'c1', name, arguments: args as never })
      const result = await tool.execute('c1', valid)
      const block = result.content[0]
      return { text: block?.type === 'text' ? block.text : '', isError: result.isError === true }
    }
  }
}

describe('the tools of the workspace', () => {
  it('are five, each with a schema the loop can validate, and touch nothing but the workspace', async () => {
    const { store } = await begin()
    const tools = createWorkspaceTools(store, { task: 't', note: 'n', step: () => 1 })
    expect(tools.map((tool) => tool.name)).toEqual(['list_files', 'read_file', 'write_file', 'edit_file', 'search_files'])
    for (const tool of tools) expect(JSON.stringify(tool.parameters).length).toBeLessThan(16_000)
  })

  it('write_file creates a file and replaces it, saying which', async () => {
    const run = await begin()
    expect(await run.call('write_file', { path: 'site/index.html', content: '<h1>Hi</h1>' })).toEqual({ text: 'Created site/index.html (11 bytes).', isError: false })
    expect(await run.call('write_file', { path: 'site/index.html', content: '<h1>Hello</h1>' })).toEqual({ text: 'Replaced site/index.html (14 bytes).', isError: false })
    expect(await run.call('write_file', { path: 'site/index.html', content: '<h1>Hello</h1>' })).toEqual({ text: 'site/index.html already holds this text, so nothing changed.', isError: false })
  })

  it('refuses a path the rules refuse, as an error with words, and writes nothing', async () => {
    const run = await begin()
    for (const path of ['../x', '/etc/passwd', 'a//b', 'C:/x', 'CON', 'a\\b']) {
      const result = await run.call('write_file', { path, content: 'x' })
      expect(result.isError, path).toBe(true)
      expect(result.text.length, path).toBeGreaterThan(10)
    }
    expect(await run.store.files()).toEqual([])
    expect(await run.store.checkpoints()).toEqual([])
  })

  it('refuses a write past a bound, as an error that says nothing was written', async () => {
    const run = await begin()
    const result = await run.call('write_file', { path: 'big.txt', content: 'x'.repeat(200_000) })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('Nothing was written.')
  })

  it('read_file shows a range, and says there is no such file', async () => {
    const run = await begin()
    await run.call('write_file', { path: 'a.txt', content: 'one\ntwo\nthree\n' })
    expect((await run.call('read_file', { path: 'a.txt', from_line: '2', lines: 1 })).text).toBe('a.txt (3 lines, 14 bytes), lines 2-2:\ntwo\n[more: go on from line 3]')
    const missing = await run.call('read_file', { path: 'nope.txt' })
    expect(missing.isError).toBe(true)
    expect(missing.text).toContain('There is no file nope.txt')
    expect((await run.call('read_file', { path: '../a.txt' })).isError).toBe(true)
  })

  it('edit_file replaces a span that occurs once', async () => {
    const run = await begin()
    await run.call('write_file', { path: 'a.txt', content: 'hello world' })
    expect(await run.call('edit_file', { path: 'a.txt', old_text: 'world', new_text: 'there' })).toEqual({ text: 'Edited a.txt (11 bytes).', isError: false })
    expect(await run.store.read('a.txt')).toBe('hello there')
  })

  it('edit_file with a span that occurs twice changes nothing and says how many times', async () => {
    const run = await begin()
    await run.call('write_file', { path: 'a.txt', content: 'ab ab' })
    const result = await run.call('edit_file', { path: 'a.txt', old_text: 'ab', new_text: 'x' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('occurs 2 times')
    expect(await run.store.read('a.txt')).toBe('ab ab')
  })

  it('edit_file with a span that is not there changes nothing and takes no checkpoint', async () => {
    const run = await begin()
    await run.call('write_file', { path: 'a.txt', content: 'hello' })
    run.step.current = 2
    const result = await run.call('edit_file', { path: 'a.txt', old_text: 'bye', new_text: 'x' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('does not occur')
    expect((await run.store.checkpoints()).length).toBe(1)
  })

  it('edit_file on a file that is not there says so', async () => {
    const run = await begin()
    const result = await run.call('edit_file', { path: 'a.txt', old_text: 'a', new_text: 'b' })
    expect(result.isError).toBe(true)
    expect(result.text).toContain('There is no file a.txt')
  })

  it('list_files lists everything or one folder, and refuses a folder the path rules refuse', async () => {
    const run = await begin()
    await run.call('write_file', { path: 'site/a.html', content: '12345' })
    await run.call('write_file', { path: 'notes.txt', content: '1' })
    expect((await run.call('list_files', {})).text).toBe('2 files, 6 bytes:\nnotes.txt (1 bytes)\nsite/a.html (5 bytes)')
    expect((await run.call('list_files', { folder: 'site/' })).text).toContain('1 files in site/')
    expect((await run.call('list_files', { folder: '../' })).isError).toBe(true)
  })

  it('search_files finds text, takes a regular expression only when asked, and refuses a pattern that would run away', async () => {
    const run = await begin()
    await run.call('write_file', { path: 'a.txt', content: 'Hello\nworld' })
    expect((await run.call('search_files', { pattern: 'hello', ignore_case: true })).text).toBe('1 match in 1 of 1 file:\na.txt:1: Hello')
    expect((await run.call('search_files', { pattern: 'wor.d' })).text).toBe('No match in 1 file.')
    expect((await run.call('search_files', { pattern: 'wor.d', regex: true })).text).toContain('a.txt:2: world')
    const refused = await run.call('search_files', { pattern: '(a+)+$', regex: true })
    expect(refused.isError).toBe(true)
  })

  it('takes one checkpoint before the first change of a step, whichever tool makes it', async () => {
    const run = await begin()
    await run.call('write_file', { path: 'a.txt', content: 'one' })
    await run.call('write_file', { path: 'b.txt', content: 'two' })
    await run.call('edit_file', { path: 'a.txt', old_text: 'one', new_text: '1' })
    expect((await run.store.checkpoints()).length).toBe(1)
    run.step.current = 2
    await run.call('edit_file', { path: 'a.txt', old_text: '1', new_text: 'uno' })
    const list = await run.store.checkpoints()
    expect(list.map((each) => [each.task, each.step, each.note])).toEqual([['t1', 2, 'Build a page'], ['t1', 1, 'Build a page']])
  })

  it('counts every call by tool and outcome', async () => {
    const run = await begin()
    await run.call('write_file', { path: 'a.txt', content: 'x' })
    await run.call('write_file', { path: '../a', content: 'x' })
    await run.call('read_file', { path: 'a.txt' })
    await run.call('list_files', {})
    const usage = await run.store.usage()
    expect(usage.calls.write_file).toEqual({ ok: 1, error: 1 })
    expect(usage.calls.read_file).toEqual({ ok: 1, error: 0 })
    expect(usage.calls.list_files).toEqual({ ok: 1, error: 0 })
  })

  it('answers a store that fails in words and not as a stack', async () => {
    const run = await begin()
    const broken: WorkspaceStore = { ...run.store, files: async () => { throw new Error('boom: /secret/path') } }
    const tool = createWorkspaceTools(broken, { task: 't', note: 'n', step: () => 1 }).find((each) => each.name === 'list_files') as AgentTool<any>
    const result = await tool.execute('c1', {})
    const block = result.content[0]
    expect(result.isError).toBe(true)
    expect(block?.type === 'text' ? block.text : '').toBe('The workspace could not be reached just now. Try the call again.')
  })
})
