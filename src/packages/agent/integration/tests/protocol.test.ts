import { describe, expect, it } from 'vitest'
import { MAX_MESSAGE_CHARS, NO_TASKS } from '../bounds.js'
import { parseHostMessage, parsePanelMessage } from '../protocol.js'

describe('what the two pages of the built-in agent say to each other', () => {
  it('reads each message the panel can send', () => {
    expect(parsePanelMessage({ type: 'hello' })).toEqual({ type: 'hello' })
    expect(parsePanelMessage({ type: 'stop' })).toEqual({ type: 'stop' })
    expect(parsePanelMessage({ type: 'open', id: 'a' })).toEqual({ type: 'open', id: 'a' })
    expect(parsePanelMessage({ type: 'remove', id: 'a' })).toEqual({ type: 'remove', id: 'a' })
    expect(parsePanelMessage({ type: 'send', id: null, text: 'hi' })).toEqual({ type: 'send', id: null, text: 'hi' })
  })

  it('reads the panel asking for the mode and the page saying it, and refuses a mode that is none of the four', () => {
    expect(parsePanelMessage({ type: 'mode' })).toEqual({ type: 'mode' })
    for (const mode of ['manual', 'edits', 'plan', 'auto']) expect(parseHostMessage({ type: 'mode', mode })).toEqual({ type: 'mode', mode })
    for (const odd of [undefined, null, 'Manual', 'ask', '', 3, {}]) expect(parseHostMessage({ type: 'mode', mode: odd })).toBeNull()
  })

  it('refuses a send with no words, too many words, or an id that is not one', () => {
    expect(parsePanelMessage({ type: 'send', id: null, text: '   ' })).toBeNull()
    expect(parsePanelMessage({ type: 'send', id: null, text: 'x'.repeat(MAX_MESSAGE_CHARS + 1) })).toBeNull()
    expect(parsePanelMessage({ type: 'send', id: 7, text: 'hi' })).toBeNull()
    expect(parsePanelMessage({ type: 'open' })).toBeNull()
  })

  it('refuses anything else a page posts', () => {
    for (const odd of [null, 'hello', 4, [], { type: 'launch' }, { type: 7 }]) {
      expect(parsePanelMessage(odd)).toBeNull()
      expect(parseHostMessage(odd)).toBeNull()
    }
  })

  it('reads the messages of the hidden page and refuses a list or a failure of the wrong shape', () => {
    expect(parseHostMessage({ type: 'up' })).toEqual({ type: 'up' })
    expect(parseHostMessage({ type: 'delta', id: 'a', text: 'x' })).toEqual({ type: 'delta', id: 'a', text: 'x' })
    expect(parseHostMessage({ type: 'list', conversations: [{ id: 'a', title: 't', updatedAt: 1, messages: 2 }], usage: { conversations: 1, bytes: 10 } })).not.toBeNull()
    expect(parseHostMessage({ type: 'list', conversations: [{ id: 'a' }], usage: { conversations: 1, bytes: 10 } })).toBeNull()
    expect(parseHostMessage({ type: 'failed', id: null, code: 'no-model', message: 'm' })).toEqual({ type: 'failed', id: null, code: 'no-model', message: 'm' })
    expect(parseHostMessage({ type: 'failed', id: null, code: 'other', message: 'm' })).toBeNull()
  })

  it('reads Pause, Resume and the words the person adds to a task, and refuses words that are none or too many', () => {
    expect(parsePanelMessage({ type: 'pause' })).toEqual({ type: 'pause' })
    expect(parsePanelMessage({ type: 'resume' })).toEqual({ type: 'resume' })
    expect(parsePanelMessage({ type: 'steer', text: 'use the second page' })).toEqual({ type: 'steer', text: 'use the second page' })
    expect(parsePanelMessage({ type: 'steer', text: '  ' })).toBeNull()
    expect(parsePanelMessage({ type: 'steer', text: 'x'.repeat(MAX_MESSAGE_CHARS + 1) })).toBeNull()
    expect(parsePanelMessage({ type: 'steer' })).toBeNull()
    expect(parsePanelMessage({ type: 'steer', text: 4 })).toBeNull()
  })

  it('reads the counts of the tasks in a list, and takes a list without them as no tasks', () => {
    const conversations = [{ id: 'a', title: 't', updatedAt: 1, messages: 2 }]
    const tasks = { done: 1, stopped: 2, paused: 0, stepLimit: 1, tokenLimit: 0, failed: 0, running: 0, steps: 9, tokens: 400 }
    expect(parseHostMessage({ type: 'list', conversations, usage: { conversations: 1, bytes: 10, tasks } })).toMatchObject({ usage: { tasks } })
    expect(parseHostMessage({ type: 'list', conversations, usage: { conversations: 1, bytes: 10 } })).toMatchObject({ usage: { tasks: NO_TASKS } })
    expect(parseHostMessage({ type: 'list', conversations, usage: { conversations: 1, bytes: 10, tasks: { done: 1 } } })).toBeNull()
    expect(parseHostMessage({ type: 'list', conversations, usage: { conversations: 1, bytes: 10, tasks: { ...tasks, steps: 'many' } } })).toBeNull()
  })

  describe('a conversation with tasks', () => {
    const call = { id: 'c1', name: 'read_page', outcome: 'ok', summary: 'A page' }
    const task = { id: 't1', after: 0, state: 'done', startedAt: 1, tokens: 20, steps: [{ kind: 'model', text: 'Hi', calls: [call], tokens: 20 }, { kind: 'steer', text: 'and then' }] }
    const conversation = { id: 'a', title: 't', createdAt: 1, updatedAt: 2, messages: [{ role: 'user', text: 'hi' }], tasks: [task] }
    const parsed = (value: unknown): unknown => parseHostMessage({ type: 'conversation', conversation: value, streaming: '' })

    it('is read with its tasks, steps and calls', () => {
      expect(parsed(conversation)).toMatchObject({ type: 'conversation', conversation: { tasks: [{ id: 't1', state: 'done' }] } })
      expect(parsed({ ...conversation, tasks: undefined })).not.toBeNull()
    })

    it('is read with each of the four ways a call can stand, and refused for any other word', () => {
      const withCall = (outcome: unknown): unknown => parsed({ ...conversation, tasks: [{ ...task, steps: [{ kind: 'model', text: '', tokens: 1, calls: [{ ...call, outcome }] }] }] })
      for (const outcome of ['pending', 'ok', 'error', 'declined']) expect(withCall(outcome), outcome).not.toBeNull()
      for (const outcome of ['denied', 'refused', 'failed', 'Declined', '', 'constructor', 7, null, undefined, ['declined']]) expect(withCall(outcome), String(outcome)).toBeNull()
    })

    it('is read with the count of its steps that keep no words, and refused when that is not a count', () => {
      const bare = { kind: 'model', text: '', calls: [{ id: '', name: 'read_page', outcome: 'ok', summary: '' }], tokens: 20 }
      expect(parsed({ ...conversation, tasks: [{ ...task, compacted: 1, steps: [bare, { kind: 'steer', text: 'and then' }] }] })).toMatchObject({ conversation: { tasks: [{ compacted: 1 }] } })
      for (const compacted of [-1, 1.5, '1', null, [1]]) expect(parsed({ ...conversation, tasks: [{ ...task, compacted }] }), String(compacted)).toBeNull()
    })

    it('is read with the reasoning of a step as text, and refused when it is anything else', () => {
      const thought = (thinking: unknown): unknown => parsed({ ...conversation, tasks: [{ ...task, steps: [{ kind: 'model', text: 'Hi', calls: [], tokens: 1, thinking }] }] })
      expect(thought('I will read it.')).toMatchObject({ conversation: { tasks: [{ steps: [{ thinking: 'I will read it.' }] }] } })
      expect(thought('')).not.toBeNull()
      expect(thought(undefined)).not.toBeNull()
      for (const wrong of [7, null, ['I will'], { text: 'I will' }]) expect(thought(wrong), String(wrong)).toBeNull()
    })

    it('is read with the mark of a step whose model did not share its reasoning, and with none: a record kept before the mark existed still reads', () => {
      const marked = (thoughtUnshared: unknown): unknown => parsed({ ...conversation, tasks: [{ ...task, steps: [{ kind: 'model', text: 'Hi', calls: [], tokens: 1, thoughtUnshared }] }] })
      expect(marked(true)).toMatchObject({ conversation: { tasks: [{ steps: [{ thoughtUnshared: true }] }] } })
      expect(marked(undefined)).not.toBeNull()
      for (const wrong of [false, 1, 'true', null, {}]) expect(marked(wrong), String(wrong)).toBeNull()
    })

    it('is read when it failed, with the way the call to the model ended it or with none, so a task kept before it said why still reads', () => {
      const failed = { ...task, state: 'failed', steps: [] }
      expect(parsed({ ...conversation, tasks: [{ ...failed, error: 'budget' }] })).toMatchObject({ conversation: { tasks: [{ state: 'failed', error: 'budget' }] } })
      expect(parsed({ ...conversation, tasks: [{ ...failed, error: 'limit' }] })).toMatchObject({ conversation: { tasks: [{ error: 'limit' }] } })
      expect(parsed({ ...conversation, tasks: [failed] })).toMatchObject({ conversation: { tasks: [{ state: 'failed' }] } })
      expect((parsed({ ...conversation, tasks: [failed] }) as { conversation: { tasks: Array<{ error?: string }> } }).conversation.tasks[0]?.error).toBeUndefined()
      for (const error of [7, null, ['budget'], { code: 'budget' }]) expect(parsed({ ...conversation, tasks: [{ ...failed, error }] }), String(error)).toBeNull()
    })

    it('is read in each of the seven states a task can be in', () => {
      for (const state of ['running', 'paused', 'done', 'stopped', 'step-limit', 'token-limit', 'failed']) expect(parsed({ ...conversation, tasks: [{ ...task, state }] }), state).not.toBeNull()
    })

    it('is read with the calls a plan declared, and refused when they are not a list of codes and functions', () => {
      const planned = { ...call, name: 'plan', plan: [{ code: 'IPFS_0_2', fn: 'add' }] }
      const withCall = (each: unknown): unknown => parsed({ ...conversation, tasks: [{ ...task, steps: [{ kind: 'model', text: '', tokens: 1, calls: [each] }] }] })
      expect(withCall(planned)).toMatchObject({ conversation: { tasks: [{ steps: [{ calls: [{ plan: [{ code: 'IPFS_0_2', fn: 'add' }] }] }] }] } })
      for (const plan of ['add', {}, [null], [{ code: 'IPFS_0_2' }], [{ code: 1, fn: 'add' }]]) expect(withCall({ ...planned, plan })).toBeNull()
    })

    it('is refused when a task, a step or a call is of the wrong shape, or a state is not one of the seven', () => {
      expect(parsed({ ...conversation, tasks: [{ ...task, state: 'sleeping' }] })).toBeNull()
      expect(parsed({ ...conversation, tasks: [{ ...task, steps: [{ kind: 'think', text: 'x' }] }] })).toBeNull()
      expect(parsed({ ...conversation, tasks: [{ ...task, steps: [{ kind: 'model', text: 'x', tokens: 1, calls: [{ ...call, outcome: 'maybe' }] }] }] })).toBeNull()
      expect(parsed({ ...conversation, tasks: [{ ...task, tokens: 'many' }] })).toBeNull()
      expect(parsed({ ...conversation, tasks: 'none' })).toBeNull()
    })
  })

  describe('the workspace', () => {
    const point = { seq: 3, kind: 'step', task: 't1', step: 2, note: 'Build a page', at: 5, added: 1, changed: 0, removed: 0, paths: { added: ['a.txt'], changed: [], removed: [] }, effect: { removed: 1, restored: 0, reverted: 0 } }

    it('reads the panel asking for the workspace, for a restore and for the files', () => {
      expect(parsePanelMessage({ type: 'workspace' })).toEqual({ type: 'workspace' })
      expect(parsePanelMessage({ type: 'export' })).toEqual({ type: 'export' })
      expect(parsePanelMessage({ type: 'restore', seq: 3, id: null })).toEqual({ type: 'restore', seq: 3, id: null })
      expect(parsePanelMessage({ type: 'restore', seq: 3, id: 'a' })).toEqual({ type: 'restore', seq: 3, id: 'a' })
    })

    it('refuses a restore of a checkpoint that is not a whole number, or of a conversation that is not an id', () => {
      for (const seq of [-1, 1.5, '3', null, undefined, Number.NaN, Infinity]) expect(parsePanelMessage({ type: 'restore', seq, id: null }), String(seq)).toBeNull()
      expect(parsePanelMessage({ type: 'restore', seq: 1, id: 7 })).toBeNull()
      expect(parsePanelMessage({ type: 'restore', seq: 1 })).toBeNull()
    })

    it('reads the workspace the hidden page sends, and refuses one of the wrong shape', () => {
      const files = [{ path: 'a.txt', bytes: 3 }]
      expect(parseHostMessage({ type: 'workspace', files, checkpoints: [point] })).toEqual({ type: 'workspace', files, checkpoints: [point] })
      expect(parseHostMessage({ type: 'workspace', files: [{ path: 'a.txt', bytes: -1 }], checkpoints: [] })).toBeNull()
      expect(parseHostMessage({ type: 'workspace', files, checkpoints: [{ ...point, kind: 'other' }] })).toBeNull()
      expect(parseHostMessage({ type: 'workspace', files, checkpoints: [{ ...point, paths: { added: [1], changed: [], removed: [] } }] })).toBeNull()
      expect(parseHostMessage({ type: 'workspace', files, checkpoints: [{ ...point, effect: undefined }] })).toBeNull()
      expect(parseHostMessage({ type: 'workspace', files: 'none', checkpoints: [] })).toBeNull()
    })

    it('reads the files sent for a folder, keeping only their path and text, and refuses a file of the wrong shape', () => {
      expect(parseHostMessage({ type: 'export-files', files: [{ path: 'a.txt', text: 'hi', extra: 1 }] })).toEqual({ type: 'export-files', files: [{ path: 'a.txt', text: 'hi' }] })
      expect(parseHostMessage({ type: 'export-files', files: [{ path: 'a.txt' }] })).toBeNull()
      expect(parseHostMessage({ type: 'export-files' })).toBeNull()
    })

    it('reads a restore as a step of a task', () => {
      const task = { id: 't1', after: 0, state: 'paused', startedAt: 1, tokens: 20, steps: [{ kind: 'restore', text: 'Put the workspace back.' }] }
      const conversation = { id: 'a', title: 't', createdAt: 1, updatedAt: 2, messages: [{ role: 'user', text: 'hi' }], tasks: [task] }
      expect(parseHostMessage({ type: 'conversation', conversation, streaming: '' })).not.toBeNull()
    })
  })
})
