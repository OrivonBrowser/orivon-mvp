import { describe, expect, it } from 'vitest'
import { INITIAL, latestTask, reduce, shownItems, shownMessages, taskControl, taskHeading, usageLine, waiting, worthShowing } from '../panel-model.js'
import type { PanelEvent, PanelState } from '../panel-model.js'
import type { HostMessage } from '../protocol.js'
import { NO_TASKS } from '../bounds.js'
import type { StoredConversation, StoredStep, StoredTask } from '../bounds.js'

const conversation = (messages: StoredConversation['messages'] = [{ role: 'user', text: 'hi' }]): StoredConversation => ({ id: 'a', title: 'hi', createdAt: 1, updatedAt: 1, messages })
const host = (message: HostMessage): PanelEvent => ({ kind: 'host', message })
const run = (events: readonly PanelEvent[], from: PanelState = INITIAL): PanelState => events.reduce(reduce, from)

describe('what the built-in agent panel shows', () => {
  it('starts not connected, on a conversation that has not begun', () => {
    expect(INITIAL).toMatchObject({ connected: false, view: 'chat', current: null, busy: false })
  })

  it('is connected once the page says it is ready, and busy when an answer is already being written', () => {
    expect(run([host({ type: 'ready', busy: 'a' })])).toMatchObject({ connected: true, busy: true })
  })

  it('shows the message the person sent, then the answer as it is written, then the kept answer', () => {
    let state = run([{ kind: 'sent' }, host({ type: 'conversation', conversation: conversation(), streaming: '' })])
    expect(state.busy).toBe(true)
    expect(waiting(state)).toBe(true)
    state = run([host({ type: 'delta', id: 'a', text: 'He' }), host({ type: 'delta', id: 'a', text: 'llo' })], state)
    expect(waiting(state)).toBe(false)
    expect(shownMessages(state)).toEqual([
      { role: 'user', text: 'hi', live: false, cut: false },
      { role: 'assistant', text: 'Hello', live: true, cut: false }
    ])
    state = run([host({ type: 'conversation', conversation: conversation([{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hello' }]), streaming: '' }), host({ type: 'done', id: 'a', stopReason: 'end' })], state)
    expect(state).toMatchObject({ busy: false, streaming: null })
    expect(shownMessages(state).map((message) => message.live)).toEqual([false, false])
  })

  it('ignores the words of an answer that belongs to another conversation', () => {
    const state = run([host({ type: 'conversation', conversation: conversation(), streaming: '' }), host({ type: 'delta', id: 'other', text: 'x' })])
    expect(state.streaming).toBeNull()
  })

  it('picks an answer up in the middle when a conversation is opened while it is written', () => {
    const state = run([host({ type: 'conversation', conversation: conversation(), streaming: 'Par' }), host({ type: 'delta', id: 'a', text: 'tial' })])
    expect(shownMessages(state).at(-1)).toMatchObject({ text: 'Partial', live: true })
  })

  it('marks a stopped answer and lets the person send again', () => {
    const stopped = conversation([{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Par', cut: true }])
    const state = run([{ kind: 'sent' }, host({ type: 'conversation', conversation: stopped, streaming: '' }), host({ type: 'done', id: 'a', stopReason: 'cancelled' })])
    expect(state.busy).toBe(false)
    expect(shownMessages(state).at(-1)).toMatchObject({ cut: true })
  })

  it('shows why a request failed, until the person dismisses it or sends again', () => {
    let state = run([{ kind: 'sent' }, host({ type: 'failed', id: 'a', code: 'no-model', message: 'Not allowed.' })])
    expect(state).toMatchObject({ busy: false, error: 'Not allowed.' })
    state = reduce(state, { kind: 'dismiss' })
    expect(state.error).toBeNull()
    state = run([host({ type: 'failed', id: null, code: 'busy', message: 'again' }), { kind: 'sent' }])
    expect(state.error).toBeNull()
  })

  it('drops the conversation on show when the list no longer holds it', () => {
    const shown = run([host({ type: 'conversation', conversation: conversation(), streaming: '' })])
    expect(run([host({ type: 'list', conversations: [], usage: { conversations: 0, bytes: 0, tasks: NO_TASKS } })], shown).current).toBeNull()
    expect(run([host({ type: 'list', conversations: [{ id: 'a', title: 'hi', updatedAt: 1, messages: 1 }], usage: { conversations: 1, bytes: 40, tasks: NO_TASKS } })], shown).current).not.toBeNull()
  })

  it('starts a new conversation on New and switches between the list and the conversation', () => {
    const shown = run([host({ type: 'conversation', conversation: conversation(), streaming: '' })])
    expect(reduce(shown, { kind: 'new' })).toMatchObject({ current: null, view: 'chat' })
    expect(reduce(shown, { kind: 'show', view: 'list' }).view).toBe('list')
  })

  it('keeps the notice about deleted conversations until it is dismissed', () => {
    const state = run([host({ type: 'notice', text: '1 of the oldest conversations was deleted.' })])
    expect(state.notice).toContain('deleted')
    expect(reduce(state, { kind: 'dismiss' }).notice).toBeNull()
  })

  it('states how much is kept against the caps', () => {
    expect(usageLine(null)).toBe('')
    expect(usageLine({ conversations: 3, bytes: 2048, tasks: NO_TASKS })).toBe('3 of 40 conversations, 2.0 KiB of 4 MiB')
  })
})

const call = (name: string, outcome: 'pending' | 'ok' | 'error' = 'ok', summary = ''): StoredStep & { kind: 'model' } => ({ kind: 'model', text: '', calls: [{ id: `${name}-1`, name, outcome, summary }], tokens: 10 })
const plain: StoredStep = { kind: 'model', text: 'Hello', calls: [], tokens: 10 }
const taskOf = (state: StoredTask['state'], steps: readonly StoredStep[], more: Partial<StoredTask> = {}): StoredTask => ({ id: 't1', after: 0, state, startedAt: 1, tokens: 1234, steps, ...more })
const withTask = (task: StoredTask, messages: StoredConversation['messages'] = [{ role: 'user', text: 'hi' }]): StoredConversation => ({ ...conversation(messages), tasks: [task] })

describe('what the built-in agent panel shows of a task', () => {
  it('draws no card for a plain answer, which needs none', () => {
    expect(worthShowing(taskOf('done', [plain]))).toBe(false)
    expect(worthShowing(taskOf('stopped', [plain]))).toBe(false)
    expect(worthShowing(taskOf('running', []))).toBe(false)
  })

  it('draws a card once a tool was called, words were added, or there were several steps', () => {
    expect(worthShowing(taskOf('running', [call('read_page')]))).toBe(true)
    expect(worthShowing(taskOf('done', [plain, { kind: 'steer', text: 'more' }]))).toBe(true)
    expect(worthShowing(taskOf('done', [plain, plain]))).toBe(true)
  })

  it('draws a card for a paused task, a limit and a task a restart cut off, whatever its steps', () => {
    expect(worthShowing(taskOf('paused', []))).toBe(true)
    expect(worthShowing(taskOf('step-limit', [plain]))).toBe(true)
    expect(worthShowing(taskOf('token-limit', []))).toBe(true)
    expect(worthShowing(taskOf('stopped', [plain], { interrupted: true }))).toBe(true)
  })

  it('heads each task with how it stands or ended and how far it got', () => {
    const steps = [plain, call('read_page')]
    expect(taskHeading(taskOf('running', steps))).toBe('Working: 2 steps so far')
    expect(taskHeading(taskOf('paused', [plain]))).toBe('Paused after 1 step')
    expect(taskHeading(taskOf('done', steps))).toBe('Done in 2 steps')
    expect(taskHeading(taskOf('stopped', steps))).toBe('Stopped after 2 steps')
    expect(taskHeading(taskOf('stopped', steps, { interrupted: true }))).toBe('Stopped when the agent was closed after 2 steps')
    expect(taskHeading(taskOf('step-limit', steps))).toBe('Stopped at the step limit of 10 after 2 steps')
    expect(taskHeading(taskOf('token-limit', steps))).toBe('Stopped at the token limit of 100,000 after 2 steps')
    expect(taskHeading(taskOf('failed', []))).toBe('Failed after 0 steps')
  })

  it('puts the card after the message that began the task and before its answer', () => {
    const task = taskOf('done', [call('read_page', 'ok', 'A page'), plain])
    const state = run([host({ type: 'conversation', conversation: withTask(task, [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hello' }]), streaming: '' })])
    const items = shownItems(state)
    expect(items.map((item) => item.kind)).toEqual(['message', 'task', 'message'])
    const card = items[1]
    expect(card?.kind === 'task' ? card.task : null).toMatchObject({
      heading: 'Done in 2 steps',
      tokens: '1,234 of 100,000 tokens',
      steps: [{ kind: 'model', label: 'Step 1', calls: [{ name: 'read_page', outcome: 'ok', summary: 'A page' }] }, { kind: 'model', label: 'Step 2', text: 'Hello' }]
    })
  })

  it('numbers only the model steps and labels the words the person added as theirs', () => {
    const task = taskOf('running', [call('a'), { kind: 'steer', text: 'use the second page' }, call('b')])
    const card = shownItems(run([host({ type: 'conversation', conversation: withTask(task), streaming: '' })])).find((item) => item.kind === 'task')
    expect(card?.kind === 'task' ? card.task.steps.map((step) => step.label) : null).toEqual(['Step 1', 'You added', 'Step 2'])
  })

  it('keeps the message list as it was when no task needs a card', () => {
    const state = run([host({ type: 'conversation', conversation: withTask(taskOf('done', [plain])), streaming: '' })])
    expect(shownItems(state).map((item) => item.kind)).toEqual(['message'])
    expect(shownMessages(state)).toHaveLength(1)
  })

  it('offers Pause while the task runs and Resume while it is paused, and neither when none is under way', () => {
    const running = run([{ kind: 'sent' }, host({ type: 'conversation', conversation: withTask(taskOf('running', [])), streaming: '' })])
    expect(taskControl(running)).toBe('running')
    const paused = run([host({ type: 'conversation', conversation: withTask(taskOf('paused', [plain])), streaming: '' })], running)
    expect(taskControl(paused)).toBe('paused')
    const ended = run([host({ type: 'conversation', conversation: withTask(taskOf('done', [plain])), streaming: '' }), host({ type: 'done', id: 'a', stopReason: 'end' })], paused)
    expect(taskControl(ended)).toBeNull()
    expect(taskControl(INITIAL)).toBeNull()
    expect(latestTask(ended)?.state).toBe('done')
  })

  it('draws a card at once for a task the person has added words to, so the words are seen waiting', () => {
    const state = run([{ kind: 'sent' }, host({ type: 'conversation', conversation: withTask(taskOf('running', [])), streaming: '' })])
    expect(shownItems(state).map((item) => item.kind)).toEqual(['message'])
    expect(shownItems(reduce(state, { kind: 'steered' })).map((item) => item.kind)).toEqual(['message', 'task'])
  })

  it('does not say it waits for the model while the task is paused between steps', () => {
    const running = run([{ kind: 'sent' }, host({ type: 'conversation', conversation: withTask(taskOf('running', [call('a')])), streaming: '' })])
    expect(waiting(running)).toBe(true)
    expect(waiting(run([host({ type: 'conversation', conversation: withTask(taskOf('paused', [call('a')])), streaming: '' })], running))).toBe(false)
  })

  it('counts the words the person added until a step has read them', () => {
    let state = run([{ kind: 'sent' }, host({ type: 'conversation', conversation: withTask(taskOf('running', [call('a')])), streaming: '' }), { kind: 'steered' }])
    const unread = (): number | null => { const card = shownItems(state).find((item) => item.kind === 'task'); return card?.kind === 'task' ? card.task.unread : null }
    expect(unread()).toBe(1)
    state = run([host({ type: 'conversation', conversation: withTask(taskOf('running', [call('a'), { kind: 'steer', text: 'x' }])), streaming: '' })], state)
    expect(unread()).toBe(0)
    state = run([host({ type: 'done', id: 'a', stopReason: 'end' })], run([{ kind: 'steered' }], state))
    expect(state.steered).toBe(0)
  })
})

