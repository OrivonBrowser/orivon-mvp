import { describe, expect, it } from 'vitest'
import type { StoredCall, StoredConversation, StoredStep, StoredTask, TaskState } from '../bounds.js'
import { recordOf, recordTitle } from '../record-model.js'

const call = (name: string, outcome: StoredCall['outcome'] = 'ok', summary = '', plan?: StoredCall['plan']): StoredCall => ({ id: `c-${name}`, name, outcome, summary, ...(plan === undefined ? {} : { plan }) })
const model = (calls: readonly StoredCall[] = [], tokens = 120, text = 'words of the model'): StoredStep => ({ kind: 'model', text, calls, tokens })
const task = (id: string, state: TaskState, steps: readonly StoredStep[], extra: Partial<StoredTask> = {}): StoredTask => ({ id, after: 0, state, startedAt: 1, tokens: steps.reduce((sum, step) => sum + (step.kind === 'model' ? step.tokens : 0), 0), steps, ...extra })
const conversation = (tasks: readonly StoredTask[]): StoredConversation => ({ id: 'a', title: 'a title', createdAt: 1, updatedAt: 1, messages: [{ role: 'user', text: 'a private message' }], tasks })

describe('the record of what the built-in agent did', () => {
  it('is empty for no conversation and for one that never ran a task', () => {
    expect(recordOf(null)).toEqual([])
    expect(recordOf(conversation([]))).toEqual([])
    expect(recordOf({ ...conversation([]), tasks: undefined } as unknown as StoredConversation)).toEqual([])
  })

  it('lists the tasks newest first, each with how it ended and the tokens it spent', () => {
    const shown = recordOf(conversation([task('t1', 'done', [model()]), task('t2', 'stopped', [model(), model()])]))
    expect(shown.map((each) => each.id)).toEqual(['t2', 't1'])
    expect(shown[0]).toMatchObject({ state: 'stopped', heading: 'Stopped after 2 steps', tokens: '240 tokens' })
    expect(shown[1]).toMatchObject({ state: 'done', heading: 'Done in 1 step', tokens: '120 tokens' })
  })

  it('shows each request to the model with its tokens, and says nothing of which model answered', () => {
    const [shown] = recordOf(conversation([task('t1', 'done', [model([], 1), model([], 412)])]))
    expect(shown?.steps.map((step) => step.text)).toEqual(['Step 1: asked your AI model, 1 token', 'Step 2: asked your AI model, 412 tokens'])
  })

  it('shows a call of a code as its code, its function and how it ended, with the words the browser gave for a refusal', () => {
    const [shown] = recordOf(conversation([task('t1', 'done', [model([
      call('IPFS_0_2__add'), call('NAMES_0_2__setRecord', 'declined', 'refused: the person did not allow it'), call('IPFS_0_2__get', 'error', 'failed: took too long'), call('WEB_FETCH_0_1__fetchText', 'pending')
    ])])]))
    expect(shown?.steps[0]?.calls).toEqual([
      { text: 'IPFS_0_2 add: done', outcome: 'ok', answer: '', plan: [] },
      { text: 'NAMES_0_2 setRecord: declined', outcome: 'declined', answer: 'refused: the person did not allow it', plan: [] },
      { text: 'IPFS_0_2 get: failed', outcome: 'error', answer: 'failed: took too long', plan: [] },
      { text: 'WEB_FETCH_0_1 fetchText: running', outcome: 'pending', answer: '', plan: [] }
    ])
  })

  it('shows a plan with its calls and the answer the person gave, and a plan still waiting as waiting', () => {
    const steps = [{ code: 'IPFS_0_2', fn: 'add' }, { code: 'NAMES_0_2', fn: 'setRecord' }]
    const [shown] = recordOf(conversation([task('t1', 'done', [model([call('plan', 'declined', 'the person did not allow it', steps)]), model([call('plan', 'pending', '', steps)])])]))
    expect(shown?.steps[0]?.calls[0]).toEqual({ text: 'Plan of 2 calls: the person did not allow it', outcome: 'declined', answer: '', plan: ['IPFS_0_2 add', 'NAMES_0_2 setRecord'] })
    expect(shown?.steps[1]?.calls[0]).toMatchObject({ text: 'Plan of 2 calls: waiting for your answer', outcome: 'pending' })
  })

  it('heads a task that ended on the person\'s no with that, and not with Done', () => {
    const [shown] = recordOf(conversation([task('t1', 'done', [model([call('plan', 'ok', 'the person allowed it')]), model([call('IPFS_0_2__provide', 'declined', 'refused: the person did not allow it')]), model()])]))
    expect(shown).toMatchObject({ state: 'done', heading: 'Nothing done after 3 steps: you said no' })
    const [worked] = recordOf(conversation([task('t1', 'done', [model([call('IPFS_0_2__add')]), model([call('IPFS_0_2__provide', 'declined')])])]))
    expect(worked?.heading).toBe('Done in 2 steps')
  })

  it('shows a plan that kept no list of calls without a count', () => {
    const [shown] = recordOf(conversation([task('t1', 'done', [model([call('plan', 'ok', 'the person allowed it')])])]))
    expect(shown?.steps[0]?.calls[0]).toMatchObject({ text: 'Plan: the person allowed it', plan: [] })
  })

  it('never holds a word the person or the model wrote: no message, step text, argument or answer of a tool outside the browser', () => {
    const shown = recordOf(conversation([task('t1', 'done', [
      { kind: 'model', text: 'secret reasoning', calls: [call('write_file', 'ok', 'wrote secret-file.txt with secret words')], tokens: 5, thinking: 'secret chain of thought' },
      { kind: 'steer', text: 'secret steer' },
      { kind: 'restore', text: 'secret checkpoint' }
    ])]))
    const text = JSON.stringify(shown)
    for (const word of ['secret', 'private message', 'a title']) expect(text).not.toContain(word)
    expect(shown[0]?.steps.map((step) => step.text)).toEqual(['Step 1: asked your AI model, 5 tokens', 'You added words to the task', 'You put the workspace back to a checkpoint'])
    expect(shown[0]?.steps[0]?.calls[0]).toEqual({ text: 'write_file: done', outcome: 'ok', answer: '', plan: [] })
  })

  it('says the budget for the budget alone, and that calls were held back for any other limit', () => {
    const ended = (error: 'budget' | 'limit'): string | null | undefined => recordOf(conversation([task('t1', 'failed', [model()], { error })]))[0]?.ended
    expect(ended('budget')).toBe('The daily limit you set for the agent\'s use of your AI model is used up. You can change it in the agent\'s entry under Integrations, on orivon://integrations.')
    expect(ended('limit')).toContain('held back')
    expect(ended('limit')).not.toContain('budget')
  })

  it('names a failed task by what the browser said, and a stopped one when the agent was closed', () => {
    const [failed] = recordOf(conversation([task('t1', 'failed', [model()], { error: 'timeout' })]))
    expect(failed?.ended).toBe('Your AI model took too long to answer.')
    const [closed] = recordOf(conversation([task('t1', 'stopped', [model()], { interrupted: true })]))
    expect(closed?.heading).toBe('Stopped when the agent was closed after 1 step')
    expect(closed?.ended).toBeNull()
    expect(recordOf(conversation([task('t1', 'done', [model()])]))[0]?.ended).toBeNull()
  })

  it('cuts the name of a tool the model made up, so a long one cannot fill the view', () => {
    const [shown] = recordOf(conversation([task('t1', 'done', [model([call('x'.repeat(500), 'error')])])]))
    expect(shown?.steps[0]?.calls[0]?.text.length).toBeLessThan(100)
  })

  it('titles the view by how many tasks it holds', () => {
    expect(recordTitle(0)).toBe('No task yet')
    expect(recordTitle(1)).toBe('1 task')
    expect(recordTitle(3)).toBe('3 tasks')
  })
})

describe('the record of a task whose older steps keep no words', () => {
  const bare = (name: string, outcome: StoredCall['outcome'] = 'ok'): StoredStep => ({ kind: 'model', text: '', calls: [{ id: '', name, outcome, summary: '' }], tokens: 50 })

  it('shows each older step by what it called, how it ended and its tokens, as it shows a step that holds its words', () => {
    const [shown] = recordOf(conversation([task('t1', 'done', [bare('IPFS_0_2__add'), bare('NAMES_0_2__setRecord', 'declined'), bare('IPFS_0_2__get', 'error'), { kind: 'steer', text: '' }, model([call('write_file')])], { compacted: 4 })]))
    expect(shown?.heading).toBe('Done in 4 steps')
    expect(shown?.steps.map((step) => step.text)).toEqual(['Step 1: asked your AI model, 50 tokens', 'Step 2: asked your AI model, 50 tokens', 'Step 3: asked your AI model, 50 tokens', 'You added words to the task', 'Step 4: asked your AI model, 120 tokens'])
    expect(shown?.steps.flatMap((step) => step.calls.map((each) => [each.text, each.outcome, each.answer]))).toEqual([
      ['IPFS_0_2 add: done', 'ok', ''], ['NAMES_0_2 setRecord: declined', 'declined', ''], ['IPFS_0_2 get: failed', 'error', ''], ['write_file: done', 'ok', '']
    ])
  })

  it('shows a plan whose words are no longer kept by how it ended', () => {
    const [shown] = recordOf(conversation([task('t1', 'done', [bare('plan'), bare('plan', 'declined'), model([call('plan', 'ok', 'the person allowed it', [{ code: 'IPFS_0_2', fn: 'add' }])])], { compacted: 2 })]))
    expect(shown?.steps.flatMap((step) => step.calls.map((each) => each.text))).toEqual(['Plan: done', 'Plan: declined', 'Plan of 1 call: the person allowed it'])
  })
})
