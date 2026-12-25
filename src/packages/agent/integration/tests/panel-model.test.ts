import { describe, expect, it } from 'vitest'
import { CALL_WORDS, CUT_WORDS, INITIAL, THOUGHT_WORDS, checkpointChanges, checkpointTitle, compactedWords, latestTask, heldWords, reduce, restoreQuestion, shownItems, shownMessages, taskControl, taskHeading, thinkingKey, usageLine, waiting, workspaceLine, worthShowing } from '../panel-model.js'
import type { PanelEvent, PanelState, ShownTask } from '../panel-model.js'
import type { HostMessage } from '../protocol.js'
import { NO_TASKS } from '../bounds.js'
import type { StoredCall, StoredConversation, StoredStep, StoredTask } from '../bounds.js'
import type { CheckpointInfo } from '../workspace/store.js'

const conversation = (messages: StoredConversation['messages'] = [{ role: 'user', text: 'hi' }]): StoredConversation => ({ id: 'a', title: 'hi', createdAt: 1, updatedAt: 1, messages })
/** A message this panel asked for. */
const host = (message: HostMessage): PanelEvent => ({ kind: 'host', message, mine: true })
/** A message the panel did not ask for: a change to a task under way, or the answer to another window's panel. */
const update = (message: HostMessage): PanelEvent => ({ kind: 'host', message })
const run = (events: readonly PanelEvent[], from: PanelState = INITIAL): PanelState => events.reduce(reduce, from)

describe('what the built-in agent panel shows', () => {
  it('leaves the person where they are while a task under way goes on', () => {
    const shown = run([host({ type: 'conversation', conversation: conversation(), streaming: '' })])
    const changed = conversation([{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'more' }])
    for (const view of ['files', 'list', 'record'] as const) {
      const after = run([{ kind: 'show', view }, { kind: 'ask-restore', seq: 1 }, update({ type: 'conversation', conversation: changed, streaming: 'x' })], shown)
      expect(after).toMatchObject({ view, restoring: 1, streaming: { id: 'a', text: 'x' } })
      expect(after.current?.messages).toHaveLength(2)
    }
    const other = run([update({ type: 'conversation', conversation: { ...changed, id: 'b' }, streaming: 'y' })], shown)
    expect(other).toMatchObject({ view: 'chat', current: { id: 'a' }, streaming: null })
    expect(run([update({ type: 'conversation', conversation: changed, streaming: '' })]).current).toBeNull()
  })

  it('shows the conversation the person opened or sent to, whatever was on show', () => {
    const state = run([host({ type: 'conversation', conversation: conversation(), streaming: '' }), { kind: 'show', view: 'list' }, host({ type: 'conversation', conversation: { ...conversation(), id: 'b' }, streaming: '' })])
    expect(state).toMatchObject({ view: 'chat', current: { id: 'b' } })
  })

  it('starts not connected, on a conversation that has not begun', () => {
    expect(INITIAL).toMatchObject({ connected: false, view: 'chat', current: null, busy: false })
  })

  it('starts saying the agent is in Manual, and takes the mode each time the page says it', () => {
    expect(INITIAL.mode).toBe('manual')
    expect(run([host({ type: 'mode', mode: 'edits' })]).mode).toBe('edits')
    expect(run([host({ type: 'mode', mode: 'plan' }), host({ type: 'mode', mode: 'manual' })]).mode).toBe('manual')
    expect(run([host({ type: 'mode', mode: 'auto' }), { kind: 'new' }]).mode).toBe('auto')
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

  it('shows the record of what the agent did, and keeps showing it while the same conversation changes under it', () => {
    const shown = run([host({ type: 'conversation', conversation: conversation(), streaming: '' })])
    const recording = reduce(shown, { kind: 'show', view: 'record' })
    expect(recording.view).toBe('record')
    const changed = { ...conversation(), updatedAt: 2 }
    expect(run([update({ type: 'conversation', conversation: changed, streaming: '' })], recording).view).toBe('record')
    expect(run([host({ type: 'conversation', conversation: { ...changed, id: 'b' }, streaming: '' })], recording).view).toBe('chat')
    expect(reduce(recording, { kind: 'new' })).toMatchObject({ view: 'chat', current: null })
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

const call = (name: string, outcome: StoredCall['outcome'] = 'ok', summary = ''): StoredStep & { kind: 'model' } => ({ kind: 'model', text: '', calls: [{ id: `${name}-1`, name, outcome, summary }], tokens: 10 })
const plain: StoredStep = { kind: 'model', text: 'Hello', calls: [], tokens: 10 }
const taskOf = (state: StoredTask['state'], steps: readonly StoredStep[], more: Partial<StoredTask> = {}): StoredTask => ({ id: 't1', after: 0, state, startedAt: 1, tokens: 1234, steps, ...more })
const withTask = (task: StoredTask, messages: StoredConversation['messages'] = [{ role: 'user', text: 'hi' }]): StoredConversation => ({ ...conversation(messages), tasks: [task] })

describe('what the built-in agent panel shows of a task', () => {
  it('says why a task was cut off at the output limit', () => {
    const state = run([host({ type: 'conversation', conversation: withTask(taskOf('token-limit', [plain], { cut: true })), streaming: '' })])
    const card = shownItems(state).find((item) => item.kind === 'task')
    expect(card?.kind === 'task' ? card.task.failure : null).toBe(CUT_WORDS)
  })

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

  it('draws a card for a task that failed, whatever its steps, to say why', () => {
    expect(worthShowing(taskOf('failed', []))).toBe(true)
    expect(worthShowing(taskOf('failed', [plain], { error: 'timeout' }))).toBe(true)
  })

  describe('the words of a failed task, read from the stored task', () => {
    const failure = (more: Partial<StoredTask>, steps: readonly StoredStep[] = []): string | null => {
      const state = run([host({ type: 'conversation', conversation: withTask(taskOf('failed', steps, more)), streaming: '' })])
      const card = shownItems(state).find((item) => item.kind === 'task')
      return card?.kind === 'task' ? card.task.failure : 'no card'
    }

    it('say the budget is used up for the budget only, and that calls were held back for every other limit', () => {
      expect(failure({ error: 'budget' })).toBe('The daily limit you set for the agent\'s use of your AI model is used up. You can change it in the agent\'s entry under Integrations, on orivon://integrations.')
      expect(failure({ error: 'limit' })).toContain('held back')
      expect(failure({ error: 'limit' })).not.toContain('budget')
    })

    it('say what ended a task that had already taken steps, and keep to the stored task, so they are there when the panel is opened again', () => {
      expect(failure({ error: 'timeout' }, [plain, call('read_page')])).toBe('Your AI model took too long to answer.')
      expect(failure({})).toBe('Your AI model did not answer.')
    })

    it('are no part of any other task\'s card', () => {
      for (const state of ['running', 'paused', 'done', 'stopped', 'step-limit', 'token-limit'] as const) {
        const shown = run([host({ type: 'conversation', conversation: withTask(taskOf(state, [plain, call('read_page')], { error: 'budget' })), streaming: '' })])
        expect(shownItems(shown).flatMap((item) => item.kind === 'task' ? [item.task.failure] : []), state).toEqual([null])
      }
    })
  })

  it('heads each task with how it stands or ended and how far it got', () => {
    const steps = [plain, call('read_page')]
    expect(taskHeading(taskOf('running', steps))).toBe('Working: 2 steps so far')
    expect(taskHeading(taskOf('paused', [plain]))).toBe('Paused after 1 step')
    expect(taskHeading(taskOf('done', steps))).toBe('Done in 2 steps')
    expect(taskHeading(taskOf('stopped', steps))).toBe('Stopped after 2 steps')
    expect(taskHeading(taskOf('stopped', steps, { interrupted: true }))).toBe('Stopped when the agent was closed after 2 steps')
    expect(taskHeading(taskOf('step-limit', steps))).toBe('Stopped at a step limit after 2 steps')
    expect(taskHeading(taskOf('token-limit', steps))).toBe('Stopped at a token limit after 2 steps')
    expect(taskHeading(taskOf('failed', []))).toBe('Failed after 0 steps')
  })

  describe('a task that ended with the person saying no', () => {
    const no = (name = 'IPFS_0_2__provide'): StoredStep => call(name, 'declined', 'refused: the person did not allow it')
    const plan = (outcome: StoredCall['outcome']): StoredStep => call('plan', outcome, outcome === 'ok' ? 'the person allowed it' : 'the person did not allow it')

    it('is not headed Done when its last call was declined and nothing but a plan ended well', () => {
      expect(taskHeading(taskOf('done', [plan('declined'), plain]))).toBe('Nothing done after 2 steps: you said no')
      expect(taskHeading(taskOf('done', [plan('ok'), no(), plain]))).toBe('Nothing done after 3 steps: you said no')
      expect(taskHeading(taskOf('done', [no()]))).toBe('Nothing done after 1 step: you said no')
      expect(taskHeading(taskOf('done', [plan('ok'), call('NAMES_0_2__setRecord', 'declined'), { kind: 'steer', text: 'now' }, plain]))).toBe('Nothing done after 3 steps: you said no')
    })

    it('stays Done when something else ended well: a call of a code, or a tool of the agent\'s own', () => {
      expect(taskHeading(taskOf('done', [call('IPFS_0_2__add'), plan('ok'), no(), plain]))).toBe('Done in 4 steps')
      expect(taskHeading(taskOf('done', [call('write_file'), no()]))).toBe('Done in 2 steps')
    })

    it('stays Done when the last call was not declined, however many were before it', () => {
      expect(taskHeading(taskOf('done', [no(), call('IPFS_0_2__add')]))).toBe('Done in 2 steps')
      expect(taskHeading(taskOf('done', [no(), call('IPFS_0_2__add', 'error', 'failed')]))).toBe('Done in 2 steps')
      expect(taskHeading(taskOf('done', [plan('declined'), call('IPFS_0_2__add', 'pending')]))).toBe('Done in 2 steps')
      expect(taskHeading(taskOf('done', [plain]))).toBe('Done in 1 step')
    })

    it('keeps the words of every other ending, which are not the person\'s no', () => {
      for (const state of ['running', 'paused', 'stopped', 'step-limit', 'token-limit', 'failed'] as const) {
        expect(taskHeading(taskOf(state, [no()])), state).toBe(taskHeading(taskOf(state, [plain])))
      }
    })

    it('shows the call as declined on the card, with the browser\'s words under it', () => {
      const task = taskOf('done', [plan('ok'), no('NAMES_0_2__setRecord'), plain])
      const state = run([host({ type: 'conversation', conversation: withTask(task), streaming: '' })])
      const card = shownItems(state).find((item) => item.kind === 'task')
      const calls = card?.kind === 'task' ? card.task.steps.flatMap((step) => step.kind === 'model' ? step.calls : []) : []
      expect(calls.map((each) => [each.name, each.outcome, CALL_WORDS[each.outcome], each.summary])).toEqual([
        ['plan', 'ok', 'done', 'the person allowed it'], ['NAMES_0_2 setRecord', 'declined', 'declined', 'refused: the person did not allow it']
      ])
      expect(card?.kind === 'task' ? card.task.heading : '').toBe('Nothing done after 3 steps: you said no')
    })
  })

  it('names how a call stands in one word each', () => {
    expect(CALL_WORDS).toEqual({ pending: 'running', ok: 'done', error: 'failed', declined: 'declined' })
  })

  it('puts the card after the message that began the task and before its answer', () => {
    const task = taskOf('done', [call('read_page', 'ok', 'A page'), plain])
    const state = run([host({ type: 'conversation', conversation: withTask(task, [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hello' }]), streaming: '' })])
    const items = shownItems(state)
    expect(items.map((item) => item.kind)).toEqual(['message', 'task', 'message'])
    const card = items[1]
    expect(card?.kind === 'task' ? card.task : null).toMatchObject({
      heading: 'Done in 2 steps',
      tokens: '1,234 tokens',
      steps: [{ kind: 'model', label: 'Step 1', calls: [{ name: 'read_page', outcome: 'ok', summary: 'A page' }] }, { kind: 'model', label: 'Step 2', text: 'Hello' }]
    })
  })

  it('names a call of a code by its code and function, and a tool of its own by its name', () => {
    const task = taskOf('done', [call('IPFS_0_2__get', 'ok'), call('NAMES_0_2__setRecord', 'declined', 'refused: the person did not allow it'), call('plan', 'ok', 'the person allowed it'), call('made_up__thing', 'ok')])
    const card = shownItems(run([host({ type: 'conversation', conversation: withTask(task), streaming: '' })])).find((item) => item.kind === 'task')
    const calls = card?.kind === 'task' ? card.task.steps.flatMap((step) => step.kind === 'model' ? step.calls : []) : []
    expect(calls).toEqual([
      { name: 'IPFS_0_2 get', outcome: 'ok', summary: '' },
      { name: 'NAMES_0_2 setRecord', outcome: 'declined', summary: 'refused: the person did not allow it' },
      { name: 'plan', outcome: 'ok', summary: 'the person allowed it' },
      { name: 'made_up__thing', outcome: 'ok', summary: '' }
    ])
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

describe('what the panel shows of the workspace', () => {
  const point = (over: Partial<CheckpointInfo> = {}): CheckpointInfo => ({
    seq: 3, kind: 'step', task: 't1', step: 2, note: 'Build a page', at: 5, added: 2, changed: 1, removed: 0,
    paths: { added: ['index.html', 'style.css'], changed: ['app.js'], removed: [] }, effect: { removed: 2, restored: 0, reverted: 1 }, ...over
  })
  const view = (checkpoints: CheckpointInfo[] = [point()]) => host({ type: 'workspace', files: [{ path: 'a.txt', bytes: 2048 }], checkpoints })

  it('keeps the files and checkpoints the hidden page sends', () => {
    expect(run([view()]).workspace).toEqual({ files: [{ path: 'a.txt', bytes: 2048 }], checkpoints: [point()] })
    expect(INITIAL.workspace).toBeNull()
  })

  it('says how much the workspace holds against what it may hold', () => {
    expect(workspaceLine(run([view()]).workspace)).toBe('1 of 100 files, 2.0 KiB of 2 MiB')
    expect(workspaceLine(null)).toBe('')
  })

  it('names a checkpoint by the step and task it was taken before, and a restore as such', () => {
    expect(checkpointTitle(point())).toBe('Before step 2 of "Build a page"')
    expect(checkpointTitle(point({ note: '' }))).toBe('Before step 2 of a task')
    expect(checkpointTitle(point({ kind: 'restore' }))).toBe('Before a restore')
  })

  it('says what a step changed: the files added, changed and removed, with the first paths', () => {
    expect(checkpointChanges(point())).toBe('Added 2 (index.html, style.css); Changed 1 (app.js).')
    expect(checkpointChanges(point({ added: 0, changed: 0, removed: 1, paths: { added: [], changed: [], removed: ['old.txt'] } }))).toBe('Removed 1 (old.txt).')
    expect(checkpointChanges(point({ added: 9, paths: { added: ['a', 'b'], changed: [], removed: [] }, changed: 0 }))).toBe('Added 9 (a, b, ...).')
    expect(checkpointChanges(point({ added: 0, changed: 0, removed: 0 }))).toBe('No file changed.')
  })

  it('asks before a restore what it does to the files there are now, and that it can be undone', () => {
    expect(restoreQuestion(point())).toBe('Put the workspace back to how it was before step 2 of "Build a page"? 2 files will be removed, 1 file will go back to the earlier text. What it holds now is kept as a checkpoint, so you can undo this.')
    expect(restoreQuestion(point({ kind: 'restore', effect: { removed: 0, restored: 1, reverted: 0 } }))).toContain('how it was before that restore? 1 file will come back.')
  })

  it('asks about one checkpoint at a time, drops the question when asked again elsewhere, and forgets a checkpoint that is gone', () => {
    let state = run([view(), { kind: 'ask-restore', seq: 3 }])
    expect(state.restoring).toBe(3)
    state = run([{ kind: 'drop-restore' }], state)
    expect(state.restoring).toBeNull()
    state = run([{ kind: 'ask-restore', seq: 3 }, view([])], state)
    expect(state.restoring).toBeNull()
    state = run([view(), { kind: 'ask-restore', seq: 3 }, { kind: 'show', view: 'chat' }], state)
    expect(state.restoring).toBeNull()
  })

  it('follows a save as a folder from the press to the words it ended with', () => {
    let state = run([{ kind: 'exporting' }])
    expect(state).toMatchObject({ exporting: true, exported: null })
    state = run([{ kind: 'exported', words: 'Saved 3 files.' }], state)
    expect(state).toMatchObject({ exporting: false, exported: 'Saved 3 files.' })
    expect(run([{ kind: 'exporting' }, host({ type: 'notice', text: 'The workspace holds no files.' })]).exporting).toBe(false)
  })

  it('shows a restore as a step of the task, with a card of its own', () => {
    const restore: StoredStep = { kind: 'restore', text: 'Put the workspace back to how it was before step 2.' }
    const task: StoredTask = { id: 't1', after: 0, state: 'done', startedAt: 1, tokens: 3, steps: [restore] }
    expect(worthShowing(task)).toBe(true)
    const state = run([host({ type: 'conversation', conversation: { ...conversation([{ role: 'user', text: 'hi' }]), tasks: [task] }, streaming: '' })])
    const item = shownItems(state).find((each) => each.kind === 'task')
    expect(item?.kind === 'task' ? item.task.steps : []).toEqual([{ kind: 'restore', label: 'You restored', text: restore.text }])
  })
})

describe('what the built-in agent panel shows of the reasoning of a step', () => {
  const thought = (thinking: string): StoredStep => ({ kind: 'model', text: 'Looking.', calls: [], tokens: 10, thinking })
  const cardOf = (task: StoredTask): ShownTask | null => {
    const found = shownItems(run([host({ type: 'conversation', conversation: withTask(task), streaming: '' })])).find((item) => item.kind === 'task')
    return found?.kind === 'task' ? found.task : null
  }

  it('is shown with its step, as the text it was given, and is empty for a step that gave none', () => {
    const card = cardOf(taskOf('done', [thought('I will <b>read</b> the page.'), call('read_page'), { ...plain, thinking: '' }]))
    expect(card?.steps.map((step) => step.kind === 'model' ? step.thinking : null)).toEqual(['I will <b>read</b> the page.', '', ''])
  })

  it('leaves the words out of the card of a plain answer, which the conversation shows under it, and keeps them in every other step', () => {
    expect(cardOf(taskOf('done', [thought('Considering.')]))?.steps).toEqual([{ kind: 'model', label: 'Step 1', text: '', thinking: 'Considering.', calls: [] }])
    expect(cardOf(taskOf('done', [thought('Considering.'), thought('Again.')]))?.steps.map((step) => step.kind === 'model' ? step.text : null)).toEqual(['Looking.', 'Looking.'])
    expect(cardOf(taskOf('done', [{ ...call('read_page'), text: 'Reading.', thinking: 'First.' }]))?.steps.map((step) => step.kind === 'model' ? step.text : null)).toEqual(['Reading.'])
    expect(cardOf(taskOf('done', [thought('Considering.'), { kind: 'steer', text: 'and then?' }]))?.steps.map((step) => step.text)).toEqual(['Looking.', 'and then?'])
  })

  it('is reason enough for a card, because it is more than the answer, and an empty one is not', () => {
    expect(worthShowing(taskOf('done', [thought('Considering.')]))).toBe(true)
    expect(worthShowing(taskOf('done', [thought('')]))).toBe(false)
    expect(worthShowing(taskOf('done', [plain]))).toBe(false)
    expect(cardOf(taskOf('done', [thought('Considering.')]))?.heading).toBe('Done in 1 step')
  })

  it('says, for a step whose model did not share it, that it thought and the connection did not share the words, and for no other step', () => {
    const unshared: StoredStep = { kind: 'model', text: 'Looking.', calls: [], tokens: 10, thoughtUnshared: true }
    const card = cardOf(taskOf('done', [unshared, call('read_page'), thought('Considering.'), { ...plain, thinking: '' }]))
    expect(card?.steps.map((step) => step.kind === 'model' ? [step.thinking, step.thoughtUnshared === true] : null)).toEqual([['', true], ['', false], ['Considering.', false], ['', false]])
    expect(THOUGHT_WORDS).toEqual({ label: 'Thought', note: 'This connection does not share the model\'s reasoning.' })
  })

  it('shows the words of the reasoning and not the mark when a step has both, which a step does not record', () => {
    const both = { kind: 'model', text: 'Looking.', calls: [], tokens: 10, thinking: 'Considering.', thoughtUnshared: true } as StoredStep
    expect(cardOf(taskOf('done', [both, call('read_page')]))?.steps.map((step) => step.kind === 'model' ? [step.thinking, step.thoughtUnshared === true] : null)).toEqual([['Considering.', false], ['', false]])
  })

  it('is no reason for a card of its own: a plain answer whose model did not share its reasoning has none, as one that gave none, and a task of several steps has the card', () => {
    const unshared: StoredStep = { kind: 'model', text: 'Looking.', calls: [], tokens: 10, thoughtUnshared: true }
    expect(worthShowing(taskOf('done', [unshared]))).toBe(false)
    expect(worthShowing(taskOf('done', [unshared, plain]))).toBe(true)
    expect(worthShowing(taskOf('done', [{ ...call('read_page'), thoughtUnshared: true }]))).toBe(true)
  })

  it('stays open on the card the person opened it on, however often the card is drawn again, and shuts when they shut it', () => {
    const key = thinkingKey('t1', 0)
    expect(INITIAL.unfolded).toEqual([])
    let state = run([{ kind: 'unfold', key, open: true }, { kind: 'unfold', key, open: true }, { kind: 'unfold', key: thinkingKey('t1', 2), open: true }])
    expect(state.unfolded).toEqual([key, thinkingKey('t1', 2)])
    state = run([host({ type: 'conversation', conversation: withTask(taskOf('running', [thought('a')])), streaming: '' }), host({ type: 'delta', id: 'a', text: 'x' })], state)
    expect(state.unfolded).toEqual([key, thinkingKey('t1', 2)])
    state = run([{ kind: 'unfold', key, open: false }], state)
    expect(state.unfolded).toEqual([thinkingKey('t1', 2)])
  })

  it('names the disclosure of a step by its task and its place, so two tasks never share one', () => {
    expect(thinkingKey('t1', 0)).not.toBe(thinkingKey('t2', 0))
    expect(thinkingKey('t1', 1)).not.toBe(thinkingKey('t1', 11))
    expect(thinkingKey('t1', 1)).not.toBe(thinkingKey('t11', 1))
  })
})

describe('what the built-in agent panel shows of a task whose older steps keep no words', () => {
  const bare = (name: string, outcome: StoredCall['outcome'] = 'ok'): StoredStep => ({ kind: 'model', text: '', calls: [{ id: '', name, outcome, summary: '' }], tokens: 10 })
  const compacted = taskOf('done', [bare('read_file'), { kind: 'steer', text: '' }, bare('IPFS_0_2__add', 'declined'), call('write_file', 'ok', 'Created.')], { compacted: 3 })

  it('draws every step, the older ones with what they called and how it ended and none of their words', () => {
    const card = shownItems(run([host({ type: 'conversation', conversation: withTask(compacted), streaming: '' })])).find((item) => item.kind === 'task')
    expect(card?.kind === 'task' ? card.task : null).toMatchObject({ heading: 'Done in 3 steps', compacted: 3 })
    const steps = card?.kind === 'task' ? card.task.steps : []
    expect(steps.map((step) => step.label)).toEqual(['Step 1', 'You added', 'Step 2', 'Step 3'])
    expect(steps[0]).toEqual({ kind: 'model', label: 'Step 1', text: '', thinking: '', calls: [{ name: 'read_file', outcome: 'ok', summary: '' }] })
    expect(steps[2]).toEqual({ kind: 'model', label: 'Step 2', text: '', thinking: '', calls: [{ name: 'IPFS_0_2 add', outcome: 'declined', summary: '' }] })
    expect(steps[3]).toMatchObject({ calls: [{ name: 'write_file', summary: 'Created.' }] })
  })

  it('says how many steps no longer hold their words, and nothing for a task that holds all of them', () => {
    expect(compactedWords(1)).toBe('The words of the first step are not kept, only the calls they made.')
    expect(compactedWords(80)).toBe('The words of the first 80 steps are not kept, only the calls they made.')
    const whole = shownItems(run([host({ type: 'conversation', conversation: withTask(taskOf('done', [call('read_file'), plain])), streaming: '' })])).find((item) => item.kind === 'task')
    expect(whole?.kind === 'task' ? whole.task.compacted : -1).toBe(0)
  })

  it('counts the added words that no step has read by the steps the record still holds', () => {
    const running = taskOf('running', [{ kind: 'steer', text: '' }, call('read_file')], { compacted: 1 })
    const state = run([{ kind: 'sent' }, host({ type: 'conversation', conversation: withTask(running), streaming: '' }), { kind: 'steered' }, { kind: 'steered' }])
    const card = shownItems(state).find((item) => item.kind === 'task')
    expect(card?.kind === 'task' ? card.task.unread : -1).toBe(1)
  })
})

describe('a panel while another panel has a task under way', () => {
  it('shows the task as soon as it starts, and keeps showing it when its own message is refused or another request fails', () => {
    let state = run([host({ type: 'ready', busy: null }), host({ type: 'busy', id: 'a' })])
    expect(state.busy).toBe(true)
    state = run([{ kind: 'sent' }, host({ type: 'failed', id: 'a', code: 'busy', message: 'The agent is still working.' }), host({ type: 'failed', id: 'gone', code: 'unavailable', message: 'gone' })], state)
    expect(state).toMatchObject({ busy: true, running: 'a', error: 'gone' })
    expect(run([host({ type: 'failed', id: 'a', code: 'provider', message: 'no answer' })], state)).toMatchObject({ busy: false, running: null })
    expect(run([host({ type: 'busy', id: null })], state)).toMatchObject({ busy: false, running: null })
  })

  it('puts back the words of a message the hidden page did not take, and only in the panel that sent it', () => {
    const refusal = { type: 'failed', id: 'a', code: 'busy', message: 'no', for: 'p1' } as const
    expect(heldWords('hello', refusal, 'p1')).toEqual({ held: null, restore: 'hello' })
    expect(heldWords('hello', refusal, 'p2')).toEqual({ held: 'hello', restore: null })
  })
})
