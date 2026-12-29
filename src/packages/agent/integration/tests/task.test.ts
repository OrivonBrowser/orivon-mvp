import { describe, expect, it } from 'vitest'
import { MAX_CONVERSATION_BYTES, conversationBytes } from '../bounds.js'
import type { StoredMessage, StoredTask } from '../bounds.js'
import { CLEARED_RESULT, MAX_CONTEXT_BYTES, MAX_REQUEST_BYTES } from '../context.js'
import { requestBytes } from '../request.js'
import { startTask } from '../task.js'
import type { RunningTask, TaskDeps, TaskResult } from '../task.js'
import { deferred, fakeTool, scripted } from './fake-stream.js'
import type { Script } from './fake-stream.js'
import { settled } from './fake-model.js'
import { problemWith, resultText } from './transcripts.js'

interface Run {
  readonly task: RunningTask
  readonly records: StoredTask[]
  readonly pieces: string[]
  readonly stream: ReturnType<typeof scripted>
}

function begin (scripts: readonly Script[] | ((index: number) => Script), options: { tools?: TaskDeps['tools'], history?: readonly StoredMessage[], prompt?: string } = {}): Run {
  const stream = scripted(scripts)
  const records: StoredTask[] = []
  const pieces: string[] = []
  let clock = 1000
  const task = startTask({
    id: 't1', after: 0, history: options.history ?? [], streamFn: stream.fn, tools: options.tools ?? [], now: () => ++clock,
    delta: (piece) => { pieces.push(piece) }, changed: (record) => { records.push(record) }
  }, options.prompt ?? 'do it')
  return { task, records, pieces, stream }
}
const roles = (run: Run, call: number): string[] => (run.stream.seen[call] ?? []).map((message) => message.role)
const modelSteps = (task: StoredTask) => task.steps.filter((step) => step.kind === 'model')

describe('a task that answers in one step', () => {
  it('answers, is done, and counts the tokens the step reported', async () => {
    const run = begin([{ text: ['The ', 'answer.'], usage: { input: 30, output: 7 } }])
    const result = await run.task.done
    expect(result).toMatchObject({ stopReason: 'end', answer: { text: 'The answer.', cut: false }, unread: [] })
    expect(result.task).toMatchObject({ id: 't1', after: 0, state: 'done', tokens: 37 })
    expect(modelSteps(result.task)).toEqual([{ kind: 'model', text: 'The answer.', calls: [], tokens: 37 }])
    expect(run.pieces).toEqual(['The ', 'answer.'])
    expect(run.stream.calls()).toBe(1)
  })

  it('hands the loop the instructions, the earlier messages of the conversation and the prompt, in that order', async () => {
    const history: StoredMessage[] = [{ role: 'user', text: 'one' }, { role: 'assistant', text: 'two' }]
    const run = begin([{ text: ['ok'] }], { history, prompt: 'three' })
    await run.task.done
    expect(roles(run, 0)).toEqual(['system', 'user', 'assistant', 'user'])
    const last = run.stream.seen[0]?.at(-1)
    expect(last).toMatchObject({ role: 'user', content: [{ type: 'text', text: 'three' }] })
  })

  it('carries only the newest of a long conversation', async () => {
    const history: StoredMessage[] = Array.from({ length: 300 }, (_, index) => ({ role: 'user', text: String(index) }))
    const run = begin([{ text: ['ok'] }], { history })
    await run.task.done
    expect(roles(run, 0)).toHaveLength(1 + 199 + 1)
  })

  it('keeps the answer as the model wrote it', async () => {
    const result = await begin([{ text: ['Half'] }]).task.done
    expect(result.answer).toEqual({ text: 'Half', cut: false })
  })
})

describe('a last step the model stopped at its output limit', () => {
  it.each([['only thought', { thought: 'Long thought.' }], ['words', { text: ['Half'] }]])('is a task cut off, never one that is done (%s)', async (_name, script) => {
    const result = await begin([{ ...script, cut: true }]).task.done
    expect(result.task).toMatchObject({ state: 'token-limit', cut: true })
    expect(result.stopReason).toBe('length')
    expect(result.answer).toEqual('text' in script ? { text: 'Half', cut: true } : null)
  })

  it('goes on when the cut step asked for a tool, and is done when the last step is whole', async () => {
    const run = begin([{ calls: [{ id: 'c1', name: 'noop' }], cut: true }, { text: ['Done.'] }], { tools: [fakeTool('noop', 'ok').tool] })
    const result = await run.task.done
    expect(result.task.state).toBe('done')
    expect(result.task.cut).toBeUndefined()
  })
})

describe('a step that thought and whose connection did not share the words', () => {
  it('is recorded with the mark and no reasoning, and a step with words of its reasoning keeps those and no mark', async () => {
    const run = begin([{ thought: '', calls: [{ id: 'c1', name: 'noop' }], usage: { input: 10, output: 5 } }, { thought: 'Weighing it.', text: ['Done.'] }], { tools: [fakeTool('noop', 'ok').tool] })
    const result = await run.task.done
    expect(modelSteps(result.task)).toEqual([
      { kind: 'model', text: '', calls: [{ id: 'c1', name: 'noop', outcome: 'ok', summary: 'ok' }], tokens: 15, thoughtUnshared: true },
      { kind: 'model', text: 'Done.', calls: [], tokens: 15, thinking: 'Weighing it.' }
    ])
  })

  it('is no more than the words of its answer for a step that gave no thought at all', async () => {
    const run = begin([{ text: ['The answer.'] }])
    const result = await run.task.done
    expect(modelSteps(result.task)).toEqual([{ kind: 'model', text: 'The answer.', calls: [], tokens: 15 }])
  })

  it('does not make a step of a request that failed before anything came but the mark', async () => {
    const run = begin([{ thought: '', fail: 'unavailable', usage: { input: 0, output: 0 } }])
    const result = await run.task.done
    expect(result.task.state).toBe('failed')
    expect(modelSteps(result.task)).toEqual([])
  })

  it('is carried through the record of a task that goes on to other steps, with the call that followed it', async () => {
    const run = begin([{ thought: '', text: ['Reading.'], calls: [{ id: 'c1', name: 'noop' }] }, { text: ['Done.'] }], { tools: [fakeTool('noop', 'ok').tool] })
    const result = await run.task.done
    const last = run.records.filter((record) => record.steps.length === 1).at(-1)
    expect(last?.steps[0]).toMatchObject({ kind: 'model', text: 'Reading.', thoughtUnshared: true, calls: [{ id: 'c1', outcome: 'ok' }] })
    expect(result.task.steps).toHaveLength(2)
  })
})

describe('a task of several steps', () => {
  it('runs a tool the model asked for, reads its result at the next step, and shows each step', async () => {
    const reader = fakeTool('read_page', 'The page says hello.')
    const run = begin([
      { text: ['I will read it.'], calls: [{ id: 'c1', name: 'read_page' }], usage: { input: 10, output: 5 } },
      { calls: [{ id: 'c2', name: 'read_page' }], usage: { input: 20, output: 5 } },
      { text: ['Done: hello.'], usage: { input: 30, output: 6 } }
    ], { tools: [reader.tool] })
    const result = await run.task.done
    expect(result.task.state).toBe('done')
    expect(result.task.tokens).toBe(15 + 25 + 36)
    expect(reader.made.map((call) => call.id)).toEqual(['c1', 'c2'])
    expect(modelSteps(result.task).map((step) => step.kind === 'model' ? step.calls.map((call) => [call.name, call.outcome, call.summary]) : [])).toEqual([
      [['read_page', 'ok', 'The page says hello.']], [['read_page', 'ok', 'The page says hello.']], []
    ])
    expect(roles(run, 1)).toEqual(['system', 'user', 'assistant', 'toolResult'])
    expect(roles(run, 2)).toEqual(['system', 'user', 'assistant', 'toolResult', 'assistant', 'toolResult'])
    expect(result.answer).toEqual({ text: 'Done: hello.', cut: false })
  })

  it('tells the person, through the record, after each step, and never before the step is known', async () => {
    const reader = fakeTool('read_page', 'text')
    const run = begin([{ calls: [{ id: 'c1', name: 'read_page' }] }, { text: ['fin'] }], { tools: [reader.tool] })
    await run.task.done
    expect(run.records.map((record) => `${record.state}:${String(record.steps.length)}`)).toEqual(['running:1', 'running:1', 'running:2', 'done:2'])
  })

  it('answers a call to a tool it was not given with an error the model reads, and goes on', async () => {
    const run = begin([{ calls: [{ id: 'c1', name: 'delete_everything' }] }, { text: ['I cannot.'] }])
    const result = await run.task.done
    const step = modelSteps(result.task)[0]
    expect(step?.kind === 'model' ? step.calls[0] : null).toMatchObject({ name: 'delete_everything', outcome: 'error', summary: expect.stringContaining('not found') })
    expect(result.task.state).toBe('done')
    expect(roles(run, 1).at(-1)).toBe('toolResult')
  })

  it('reports a tool that threw as a failed call, and lets the model decide what next', async () => {
    const broken = fakeTool('read_page', 'it broke', { fails: true })
    const run = begin([{ calls: [{ id: 'c1', name: 'read_page' }] }, { text: ['Sorry.'] }], { tools: [broken.tool] })
    const result = await run.task.done
    const step = modelSteps(result.task)[0]
    expect(step?.kind === 'model' ? step.calls[0] : null).toMatchObject({ outcome: 'error', summary: 'it broke' })
  })

  it('keeps the calls a plan declared, a code and a function each, with the call that declared them', async () => {
    const planner = fakeTool('plan', 'The person allowed the plan.', { details: { card: 'the person allowed it', plan: [{ code: 'IPFS_0_2', fn: 'add', why: 'a reason of the model' }, { nothing: true }] } })
    const run = begin([{ calls: [{ id: 'p1', name: 'plan' }] }, { text: ['ok'] }], { tools: [planner.tool] })
    const step = modelSteps((await run.task.done).task)[0]
    const call = step?.kind === 'model' ? step.calls[0] : null
    expect(call).toMatchObject({ name: 'plan', outcome: 'ok', summary: 'the person allowed it', plan: [{ code: 'IPFS_0_2', fn: 'add' }] })
    expect(JSON.stringify(call)).not.toContain('reason of the model')
  })

  it('keeps a call whose result says the person said no as declined, with the card\'s words, and reads nothing but a true mark as that', async () => {
    const answered = fakeTool('provide', '{"verdict":"declined"}', { details: { card: 'refused: the person did not allow it', declined: true } })
    const odd = fakeTool('later', 'ok', { details: { card: 'x', declined: 'true' } })
    const plain = fakeTool('read_page', 'text')
    const run = begin([{ calls: [{ id: 'c1', name: 'provide' }, { id: 'c2', name: 'later' }, { id: 'c3', name: 'read_page' }] }, { text: ['ok'] }], { tools: [answered.tool, odd.tool, plain.tool] })
    const step = modelSteps((await run.task.done).task)[0]
    const calls = step?.kind === 'model' ? step.calls : []
    expect(calls.map((call) => [call.name, call.outcome, call.summary])).toEqual([['provide', 'declined', 'refused: the person did not allow it'], ['later', 'ok', 'x'], ['read_page', 'ok', 'text']])
  })

  it('keeps no plan for a call whose details declare none', async () => {
    const reader = fakeTool('read_page', 'text', { details: { card: 'x' } })
    const run = begin([{ calls: [{ id: 'c1', name: 'read_page' }] }, { text: ['ok'] }], { tools: [reader.tool] })
    const step = modelSteps((await run.task.done).task)[0]
    expect(step?.kind === 'model' ? step.calls[0] : null).not.toHaveProperty('plan')
  })

  it('keeps of a tool\'s answer only what the person is shown', async () => {
    const wide = fakeTool('read_page', 'x'.repeat(5000))
    const run = begin([{ calls: [{ id: 'c1', name: 'read_page' }] }, { text: ['ok'] }], { tools: [wide.tool] })
    const step = modelSteps((await run.task.done).task)[0]
    expect(step?.kind === 'model' ? step.calls[0]?.summary : '').toHaveLength(300)
  })
})

describe('a tool whose result carries a picture', () => {
  const PICTURE = 'QUJD'.repeat(20_000)

  it('keeps no byte of the picture in the record, only the line the tool gave for the card, or the words when it gave none', async () => {
    for (const details of [{ card: 'checked: loaded, no problems' }, {}]) {
      const looked = fakeTool('look', 'Looked at site/dist running. The page loaded.', { details, picture: PICTURE })
      const run = begin([{ calls: [{ id: 'c1', name: 'look' }] }, { text: ['ok'] }], { tools: [looked.tool] })
      const { task } = await run.task.done
      expect(JSON.stringify(task)).not.toContain('QUJD')
      expect(JSON.stringify(run.records)).not.toContain('QUJD')
      const step = modelSteps(task)[0]
      expect(step?.kind === 'model' ? step.calls[0]?.summary : '').toBe('card' in details ? details.card : 'Looked at site/dist running. The page loaded.')
    }
  })

  it('hands the next step the picture, which the transcript keeps for the request to carry', async () => {
    const looked = fakeTool('look', 'report', { details: { card: 'checked: loaded, no problems' }, picture: PICTURE })
    const run = begin([{ calls: [{ id: 'c1', name: 'look' }] }, { text: ['ok'] }], { tools: [looked.tool] })
    await run.task.done
    const result = run.stream.seen[1]?.find((message) => message.role === 'toolResult')
    expect(result?.role === 'toolResult' ? result.content.map((part) => part.type) : []).toEqual(['text', 'image'])
  })

  it('keeps every picture while the model cannot read them, and bounds what a request carries when it can, the newest one always staying', async () => {
    const looks = Array.from({ length: 8 }, (_, step) => ({ calls: [{ id: `c${String(step)}`, name: 'look' }] }))
    const picture = 'A'.repeat(200 * 1024)
    for (const images of [false, true]) {
      const looked = fakeTool('look', 'report', { picture })
      const stream = scripted([...looks, { text: ['done'] }])
      const task = startTask({ id: 't1', after: 0, history: [], streamFn: stream.fn, tools: [looked.tool], now: () => 1, delta: () => {}, changed: () => {}, images }, 'look')
      await task.done
      const last = stream.seen.at(-1) ?? []
      const results = last.filter((message) => message.role === 'toolResult')
      const shown = results.filter((message) => message.content.some((part) => part.type === 'image'))
      expect(shown.length, `images: ${String(images)}`).toBe(images ? shown.length : 8)
      if (images) {
        expect(shown.length).toBeLessThan(8)
        expect(shown.at(-1)).toBe(results.at(-1))
        expect(shown.length * picture.length).toBeLessThan(MAX_REQUEST_BYTES)
      }
    }
  })
})

describe('a task with no limit of its own', () => {
  it('runs a task of far more steps and tokens than any limit it had to its end, and counts both for its record', async () => {
    const reader = fakeTool('read_page', 'more')
    const steps = 250
    const run = begin((index) => index < steps ? { calls: [{ id: `c${String(index)}`, name: 'read_page' }], usage: { input: 99_000, output: 1000 } } : { text: ['Finished.'], usage: { input: 99_000, output: 1000 } }, { tools: [reader.tool] })
    const result = await run.task.done
    expect(result.task.state).toBe('done')
    expect(result.stopReason).toBe('end')
    expect(run.stream.calls()).toBe(steps + 1)
    expect(modelSteps(result.task)).toHaveLength(steps + 1)
    expect(result.task.tokens).toBe((steps + 1) * 100_000)
    expect(result.task.tokens).toBeGreaterThan(25_000_000)
    expect(reader.made).toHaveLength(steps)
    expect(result.answer).toEqual({ text: 'Finished.', cut: false })
  })

  it('goes on to its last answer, however many tokens the task has used', async () => {
    const reader = fakeTool('read_page', 'more')
    const run = begin((index) => index < 4 ? { calls: [{ id: `c${String(index)}`, name: 'read_page' }], usage: { input: 5_000_000, output: 0 } } : { text: ['Finished.'] }, { tools: [reader.tool] })
    const result = await run.task.done
    expect(result.task).toMatchObject({ state: 'done', tokens: 20_000_015 })
    expect(run.stream.calls()).toBe(5)
  })

  it('keeps every step of a long task, in a record that one conversation keeps whole', async () => {
    const reader = fakeTool('read_page', 'The page says hello, in about one hundred characters of words that a tool might answer.')
    const steps = 100
    const run = begin((index) => index < steps - 1 ? { text: ['Reading the next page.'], calls: [{ id: `toolu_${String(index).padStart(20, '0')}`, name: 'read_page' }, { id: `toolu_${String(index).padStart(20, 'b')}`, name: 'read_page' }], usage: { input: 10, output: 1 } } : { text: ['Finished.'] }, { tools: [reader.tool] })
    const result = await run.task.done
    expect(modelSteps(result.task)).toHaveLength(steps)
    expect(conversationBytes({ id: 'c', title: 'a site', createdAt: 1, updatedAt: 1, messages: [], tasks: [result.task] })).toBeLessThan(MAX_CONVERSATION_BYTES / 2)
  })

  it('goes on past the last answer when the person\'s words would start one more step, however many steps came before', async () => {
    const reader = fakeTool('read_page', 'more')
    const gate = deferred()
    const run = begin((index) => index < 119 ? { calls: [{ id: `c${String(index)}`, name: 'read_page' }] } : index === 119 ? { text: ['Finished.'], until: gate.promise } : { text: ['And one more thing done.'] }, { tools: [reader.tool] })
    for (let waited = 0; run.stream.calls() < 120 && waited < 500; waited++) await settled()
    expect(run.stream.calls()).toBe(120)
    expect(run.task.steer('and one more thing')).toBe(true)
    gate.open()
    const result = await run.task.done
    expect(run.stream.calls()).toBe(121)
    expect(result.task.state).toBe('done')
    expect(result.unread).toEqual([])
  })

  it('ends only when the model has no more to do, the person stops it or the browser refuses a call', async () => {
    const reader = fakeTool('read_page', 'more')
    const hung = new Promise<void>(() => {})
    const stopped = begin((index) => index < 150 ? { calls: [{ id: `c${String(index)}`, name: 'read_page' }], usage: { input: 10, output: 1 } } : { text: ['Still going.'], until: hung }, { tools: [reader.tool] })
    for (let waited = 0; stopped.stream.calls() < 151 && waited < 500; waited++) await settled()
    expect(stopped.stream.calls()).toBe(151)
    stopped.task.stop()
    expect((await stopped.task.done).task.state).toBe('stopped')
    const refused = begin((index) => index < 130 ? { calls: [{ id: `c${String(index)}`, name: 'read_page' }], usage: { input: 10, output: 1 } } : { fail: 'budget' }, { tools: [reader.tool] })
    const result = await refused.task.done
    expect(result.task).toMatchObject({ state: 'failed', error: 'budget' })
    expect(refused.stream.calls()).toBe(131)
  })
})

describe('what each request of a task carries', () => {
  it('is the transcript made to fit: the results of old steps are cleared, the newest are whole, and no request passes the bound however long the task runs', async () => {
    const reader = fakeTool('read_page', 'x'.repeat(30_000))
    const steps = 60
    const run = begin((index) => index < steps ? { calls: [{ id: `c${String(index)}`, name: 'read_page' }], usage: { input: 10, output: 1 } } : { text: ['Done.'] }, { tools: [reader.tool], history: [{ role: 'user', text: 'before' }, { role: 'assistant', text: 'earlier answer' }] })
    const result = await run.task.done
    expect(result.task.state).toBe('done')
    expect(run.stream.calls()).toBe(steps + 1)
    for (const seen of run.stream.seen) {
      expect(seen.reduce((sum, message) => sum + requestBytes(message), 0)).toBeLessThanOrEqual(MAX_CONTEXT_BYTES)
      expect(problemWith(seen)).toBeNull()
    }
    const last = run.stream.seen.at(-1) ?? []
    expect(resultText(last.at(-1))).toBe('x'.repeat(30_000))
    expect(last.filter((message) => message.role === 'toolResult').filter((message) => resultText(message) === CLEARED_RESULT).length).toBeGreaterThan(30)
    expect(last[1]).toMatchObject({ role: 'user', content: 'before' })
    expect(last.at(-1)).toMatchObject({ role: 'toolResult', toolCallId: `c${String(steps - 1)}` })
  })
})

describe('Stop', () => {
  it('withdraws the step under way, ends the task as stopped and keeps the words so far, marked cut', async () => {
    const run = begin([{ text: ['Once upon'], until: new Promise<void>(() => {}) }])
    await settled()
    run.task.stop()
    const result = await run.task.done
    expect(result).toMatchObject({ stopReason: 'cancelled', answer: { text: 'Once upon', cut: true } })
    expect(result.task.state).toBe('stopped')
    expect(run.stream.signals[0]?.aborted).toBe(true)
  })

  it('ends a task whose tool is still running, and asks the model nothing more', async () => {
    const gate = deferred()
    const slow = fakeTool('read_page', 'late', { until: gate.promise })
    const run = begin([{ calls: [{ id: 'c1', name: 'read_page' }] }, { text: ['never'] }], { tools: [slow.tool] })
    await settled()
    run.task.stop()
    const result = await run.task.done
    expect(result.task.state).toBe('stopped')
    expect(run.stream.calls()).toBe(1)
    expect(result.answer).toBeNull()
  })

  it('ends a paused task', async () => {
    const reader = fakeTool('read_page', 'x')
    const gate = deferred()
    const run = begin([{ calls: [{ id: 'c1', name: 'read_page' }], until: gate.promise }, { text: ['never'] }], { tools: [reader.tool] })
    await settled()
    expect(run.task.pause()).toBe(true)
    gate.open()
    await settled()
    expect(run.stream.calls()).toBe(1)
    run.task.stop()
    const result = await run.task.done
    expect(result.task.state).toBe('stopped')
    expect(run.stream.calls()).toBe(1)
  })

  it('leaves the controls refused once the task has ended', async () => {
    const run = begin([{ text: ['ok'] }])
    await run.task.done
    expect([run.task.pause(), run.task.resume(), run.task.steer('late')]).toEqual([false, false, false])
    run.task.stop()
  })
})

describe('Pause', () => {
  it('lets the step under way finish and starts no next one until the person resumes', async () => {
    const reader = fakeTool('read_page', 'page')
    const gate = deferred()
    const run = begin([{ text: ['Looking.'], calls: [{ id: 'c1', name: 'read_page' }], until: gate.promise }, { text: ['Finished.'] }], { tools: [reader.tool] })
    await settled()
    expect(run.task.pause()).toBe(true)
    expect(run.records.at(-1)?.state).toBe('paused')
    gate.open()
    await settled()
    expect(run.stream.calls()).toBe(1)
    expect(reader.made).toHaveLength(1)
    expect(run.records.at(-1)?.steps).toHaveLength(1)
    expect(run.task.resume()).toBe(true)
    expect(run.records.at(-1)?.state).toBe('running')
    const result = await run.task.done
    expect(run.stream.calls()).toBe(2)
    expect(result.task.state).toBe('done')
  })

  it('does not hold a step that was going to be the last', async () => {
    const gate = deferred()
    const run = begin([{ text: ['Only step.'], until: gate.promise }])
    await settled()
    run.task.pause()
    gate.open()
    const result = await run.task.done
    expect(result.task.state).toBe('done')
  })

  it('refuses to pause what is paused, or to resume what is not', async () => {
    const gate = deferred()
    const run = begin([{ text: ['x'], until: gate.promise }])
    await settled()
    expect(run.task.resume()).toBe(false)
    expect(run.task.pause()).toBe(true)
    expect(run.task.pause()).toBe(false)
    gate.open()
    await run.task.done
  })
})

describe('Steer', () => {
  it('adds the person\'s words to the conversation as theirs, read at the next step', async () => {
    const reader = fakeTool('read_page', 'page')
    const gate = deferred()
    const run = begin([{ calls: [{ id: 'c1', name: 'read_page' }], until: gate.promise }, { text: ['Used your words.'] }], { tools: [reader.tool] })
    await settled()
    expect(run.task.steer('use the second page')).toBe(true)
    expect(run.stream.calls()).toBe(1)
    gate.open()
    const result = await run.task.done
    expect(roles(run, 1)).toEqual(['system', 'user', 'assistant', 'toolResult', 'user'])
    expect(run.stream.seen[1]?.at(-1)).toMatchObject({ role: 'user', content: 'use the second page' })
    expect(result.task.steps.map((step) => step.kind)).toEqual(['model', 'steer', 'model'])
    expect(result.task.steps[1]).toEqual({ kind: 'steer', text: 'use the second page' })
    expect(result.unread).toEqual([])
  })

  it('is read after a pause, when the person resumes', async () => {
    const reader = fakeTool('read_page', 'page')
    const gate = deferred()
    const run = begin([{ calls: [{ id: 'c1', name: 'read_page' }], until: gate.promise }, { text: ['ok'] }], { tools: [reader.tool] })
    await settled()
    run.task.pause()
    run.task.steer('change course')
    gate.open()
    await settled()
    expect(run.stream.calls()).toBe(1)
    run.task.resume()
    await run.task.done
    expect(run.stream.seen[1]?.at(-1)).toMatchObject({ role: 'user', content: 'change course' })
  })

  it('starts another step when the words arrive while the last answer is written', async () => {
    const gate = deferred()
    const run = begin([{ text: ['First answer.'], until: gate.promise }, { text: ['Second, with your words.'] }])
    await settled()
    run.task.steer('also this')
    gate.open()
    const result = await run.task.done
    expect(run.stream.calls()).toBe(2)
    expect(result.answer?.text).toBe('Second, with your words.')
  })

  it('is dropped when the person stops the task', async () => {
    const gate = deferred()
    const run = begin([{ text: ['x'], until: gate.promise }])
    await settled()
    run.task.steer('later')
    run.task.stop()
    gate.open()
    const result = await run.task.done
    expect(result.task.state).toBe('stopped')
    expect(run.stream.calls()).toBe(1)
  })
})

describe('a task that fails', () => {
  it('ends as failed with the code the browser gave, and keeps the words that came before', async () => {
    const result = await begin([{ text: ['Half'], fail: 'timeout' }]).task.done
    expect(result).toMatchObject({ stopReason: 'failed', error: 'timeout', answer: { text: 'Half', cut: true } })
    expect(result.task).toMatchObject({ state: 'failed', error: 'timeout' })
  })

  it('keeps how the call ended it, `budget` apart from every other limit, and no word an error carried', async () => {
    for (const code of ['budget', 'limit', 'denied', 'timeout', 'invalid']) {
      const result = await begin([{ fail: code }]).task.done
      expect(result, code).toMatchObject({ error: code, stopReason: 'failed' })
      expect(result.task, code).toMatchObject({ state: 'failed', error: code })
    }
    const unknown = await begin([{ fail: 'sk-secret words of a provider' }]).task.done
    expect(unknown.task.error).toBe('unavailable')
    expect(JSON.stringify(unknown.task)).not.toContain('secret')
  })

  it('does not count a request that failed before it began as a step', async () => {
    const result = await begin([{ fail: 'denied' }]).task.done
    expect(result.task).toMatchObject({ state: 'failed', error: 'denied', steps: [], tokens: 0 })
    expect(result.answer).toBeNull()
  })

  it('ends as stopped, not failed, when the browser closed the call', async () => {
    const result = await begin([{ text: ['Part'], fail: 'closed' }]).task.done
    expect(result.task.state).toBe('stopped')
    expect(result.task.error).toBeUndefined()
    expect(result.answer).toEqual({ text: 'Part', cut: true })
  })

  it('does not throw into the caller when the stream function throws', async () => {
    const run = begin(() => { throw new Error('boom') })
    const result: TaskResult = await run.task.done
    expect(result.task.state).toBe('failed')
  })
})

describe('the workspace\'s hooks into a task', () => {
  it('tells which step is under way before the tools of that step run', async () => {
    const seen: string[] = []
    const reader = fakeTool('read_page', () => { seen.push('tool'); return 'page' })
    const stream = scripted([{ calls: [{ id: 'c1', name: 'read_page' }] }, { calls: [{ id: 'c2', name: 'read_page' }] }, { text: ['done'] }])
    const task = startTask({
      id: 't1', after: 0, history: [], streamFn: stream.fn, tools: [reader.tool], now: () => 1, delta: () => {}, changed: () => {},
      stepped: (step) => { seen.push(`step ${String(step)}`) }
    }, 'go')
    await task.done
    expect(seen).toEqual(['step 1', 'tool', 'step 2', 'tool', 'step 3'])
  })

  it('records a restore at once, tells the model at its next step, and never shows it as words the person added', async () => {
    const reader = fakeTool('read_page', 'page')
    const gate = deferred()
    const run = begin([{ calls: [{ id: 'c1', name: 'read_page' }], until: gate.promise }, { text: ['Looked again.'] }], { tools: [reader.tool] })
    await settled()
    expect(run.task.restored('Put the workspace back.', 'The person restored your files.')).toBe(true)
    expect(run.records.at(-1)?.steps.at(-1)).toEqual({ kind: 'restore', text: 'Put the workspace back.' })
    gate.open()
    const result = await run.task.done
    expect(run.stream.seen[1]?.at(-1)).toMatchObject({ role: 'user', content: 'The person restored your files.' })
    expect(result.task.steps.map((step) => step.kind)).toEqual(['restore', 'model', 'model'])
    expect(result.unread).toEqual([])
  })

  it('records a restore in a paused task and holds the model\'s note until the person resumes', async () => {
    const reader = fakeTool('read_page', 'page')
    const gate = deferred()
    const run = begin([{ calls: [{ id: 'c1', name: 'read_page' }], until: gate.promise }, { text: ['ok'] }], { tools: [reader.tool] })
    await settled()
    run.task.pause()
    run.task.restored('Put the workspace back.', 'note for the model')
    gate.open()
    await settled()
    expect(run.stream.calls()).toBe(1)
    run.task.resume()
    await run.task.done
    expect(run.stream.seen[1]?.at(-1)).toMatchObject({ content: 'note for the model' })
  })

  it('refuses a restore once the task has ended', async () => {
    const run = begin([{ text: ['done'] }])
    await run.task.done
    expect(run.task.restored('x', 'y')).toBe(false)
  })
})
