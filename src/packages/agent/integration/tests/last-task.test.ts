import { describe, expect, it } from 'vitest'
import type { CallEnd, StoredConversation, StoredStep, StoredTask } from '../bounds.js'
import { LAST_TASK_PARTS, MAX_INCLUDED_TASK_BYTES, cutChars, lastTaskOf, lastTaskValues, parseLastTask } from '../last-task.js'

const bytes = (text: string): number => new TextEncoder().encode(text).length
const model = (tokens: number, ...calls: Array<[string, CallEnd, string?]>): StoredStep => ({ kind: 'model', text: 'my private reasoning', thinking: 'my hidden thinking', tokens, calls: calls.map(([name, outcome, summary], index) => ({ id: `c${String(index)}`, name, outcome, summary: summary ?? 'card words' })) })
const task = (over: Partial<StoredTask> = {}): StoredTask => ({ id: 't1', after: 0, state: 'done', startedAt: 100, tokens: 700, steps: [model(300, ['IPFS_0_2__get', 'ok', 'the note says secret things']), model(400)], ...over })
const conversation = (over: Partial<StoredConversation> = {}): StoredConversation => ({
  id: 'c1', title: 'Read the note', createdAt: 1, updatedAt: 2,
  messages: [{ role: 'user', text: 'Read the note' }, { role: 'assistant', text: 'The note is read.' }],
  tasks: [task()],
  ...over
})

describe('the most recent task, as the person may include it', () => {
  it('is the task with the latest start, across every conversation', () => {
    const older = conversation({ id: 'a', tasks: [task({ id: 'old', startedAt: 10 })] })
    const newer = conversation({ id: 'b', messages: [{ role: 'user', text: 'Second' }, { role: 'assistant', text: 'Done second.' }], tasks: [task({ id: 'new', startedAt: 500 })] })
    expect(lastTaskOf([newer, older])?.message).toBe('Second')
    expect(lastTaskOf([older, newer])?.message).toBe('Second')
  })

  it('holds the person\'s message, the agent\'s answer, how it ended, and each step as its tokens and its calls by code, function and outcome', () => {
    expect(lastTaskOf([conversation()])).toEqual({
      state: 'done',
      message: 'Read the note',
      answer: 'The note is read.',
      tokens: 700,
      steps: [{ tokens: 300, calls: [{ label: 'IPFS_0_2 get', outcome: 'ok' }] }, { tokens: 400, calls: [] }]
    })
  })

  it('states how many requests ran in each mode, as counts and nothing else, and none for a task that was told no mode', () => {
    const found = lastTaskOf([conversation({ tasks: [task({ modes: { manual: 1, plan: 2 } })] })])
    expect(found?.modes).toEqual({ manual: 1, plan: 2 })
    expect(lastTaskOf([conversation()])).not.toHaveProperty('modes')
    const hostile = lastTaskOf([conversation({ tasks: [task({ modes: { plan: 3, evil: 'what the person asked', edits: 0 } as never })] })])
    expect(hostile?.modes).toEqual({ plan: 3 })
    expect(JSON.stringify(hostile)).not.toContain('what the person asked')
  })

  it('keeps a call the person said no to as declined, and a call that failed as failed', () => {
    const found = lastTaskOf([conversation({ tasks: [task({ steps: [model(10, ['plan', 'declined', 'the person did not allow it'], ['NAMES_0_2__setRecord', 'declined', 'refused: the person did not allow it'], ['IPFS_0_2__get', 'error', 'failed: took too long']), model(5)] })] })])
    expect(found?.steps[0]?.calls).toEqual([{ label: 'plan', outcome: 'declined' }, { label: 'NAMES_0_2 setRecord', outcome: 'declined' }, { label: 'IPFS_0_2 get', outcome: 'error' }])
    expect(JSON.stringify(found)).not.toContain('did not allow')
  })

  it('leaves out the words the agent wrote in its steps and what its tools answered', () => {
    const text = JSON.stringify(lastTaskOf([conversation()]))
    expect(text).not.toMatch(/private reasoning|secret things|card words|hidden thinking/)
  })

  it('has no answer while the task is under way, and none when the next message is the person\'s own', () => {
    expect(lastTaskOf([conversation({ messages: [{ role: 'user', text: 'Read the note' }], tasks: [task({ state: 'running' })] })])?.answer).toBeNull()
    expect(lastTaskOf([conversation({ messages: [{ role: 'user', text: 'Read the note' }, { role: 'user', text: 'Again' }] })])?.answer).toBeNull()
  })

  it('is none when no conversation has run a task', () => {
    expect(lastTaskOf([])).toBeNull()
    expect(lastTaskOf([{ id: 'c1', title: 't', createdAt: 1, updatedAt: 2, messages: [{ role: 'user', text: 'hello' }] }])).toBeNull()
  })

  it('is cut to fit the bound in bytes, whatever the person and the agent wrote', () => {
    const long = 'é'.repeat(8000)
    const wide = conversation({ messages: [{ role: 'user', text: long }, { role: 'assistant', text: long }], tasks: [task({ steps: Array.from({ length: 10 }, () => model(10, ...Array.from({ length: 8 }, (_unused, index): [string, 'ok'] => [`WEB_FETCH_0_1__fetchText${String(index)}`, 'ok']))) })] })
    const found = lastTaskOf([wide])
    expect(found).not.toBeNull()
    expect(bytes(JSON.stringify(found))).toBeLessThanOrEqual(MAX_INCLUDED_TASK_BYTES)
    expect(found?.message.length).toBeGreaterThan(0)
  })
})

describe('a task whose older steps keep no words', () => {
  const bare = (tokens: number, name: string, outcome: CallEnd): StoredStep => ({ kind: 'model', text: '', tokens, calls: [{ id: '', name, outcome, summary: '' }] })

  it('is read as the steps it holds: the tokens of each and its calls by code, function and outcome', () => {
    const compacted = task({ compacted: 2, steps: [bare(100, 'IPFS_0_2__get', 'ok'), bare(200, 'write_file', 'declined'), model(400, ['read_file', 'ok', 'the note says secret things'])] })
    expect(lastTaskOf([conversation({ tasks: [compacted] })])?.steps).toEqual([
      { tokens: 100, calls: [{ label: 'IPFS_0_2 get', outcome: 'ok' }] },
      { tokens: 200, calls: [{ label: 'write_file', outcome: 'declined' }] },
      { tokens: 400, calls: [{ label: 'read_file', outcome: 'ok' }] }
    ])
  })

  it('is written and read back whole, however long the task was', () => {
    const steps = Array.from({ length: 100 }, (_, index) => index < 80 ? bare(300, 'read_file', 'ok') : model(300, ['read_file', 'ok']))
    const found = lastTaskOf([conversation({ tasks: [task({ compacted: 80, steps, tokens: 30_000 })] })])
    expect(found?.tokens).toBe(30_000)
    expect(bytes(JSON.stringify(found))).toBeLessThanOrEqual(MAX_INCLUDED_TASK_BYTES)
    expect(parseLastTask(lastTaskValues(found))).toEqual(found)
  })
})

describe('cutting words', () => {
  it('leaves words that fit as they are, and cuts the others to the limit with three dots', () => {
    expect(cutChars('short', 10)).toBe('short')
    expect(cutChars('exactly ten', 11)).toBe('exactly ten')
    expect(cutChars('one two three four', 12)).toBe('one two...')
    expect(cutChars('é'.repeat(400), 300)).toBe(`${'é'.repeat(297)}...`)
  })

  it('does not leave the start of a word that the cut fell inside: a key or a path is out whole or not at all', () => {
    expect(cutChars('my key is 0123456789abcdef0123456789abcdef', 20)).toBe('my key is...')
    expect(cutChars('look in /home/alice/projects/notes.txt now', 20)).toBe('look in...')
    expect(cutChars('https://eth.example.test/v2/0123456789abcdef0123456789abcdef', 45)).toBe('...')
  })

  it('keeps a word that ends where the cut falls, since none of it is left behind', () => {
    expect(cutChars('read /home/alice and more', 19)).toBe('read /home/alice...')
    expect(cutChars('aaa bbb ccc', 10)).toBe('aaa bbb...')
  })

  it('keeps the start of a run that is too long to be a word, so a long text with no spaces is not emptied', () => {
    const blob = '日本語'.repeat(200)
    expect(cutChars(blob, 300)).toBe(`${blob.slice(0, 297)}...`)
  })

  it('applies to what the page keeps of a task, so a key across its cut is not left as its first part', () => {
    const asked = `${'word '.repeat(236)}0123456789abcdef0123456789abcdef and the rest of it`
    const found = lastTaskOf([conversation({ messages: [{ role: 'user', text: asked }, { role: 'assistant', text: 'ok' }] })])
    expect(found?.message).toMatch(/word\.\.\.$/)
    expect(found?.message).not.toContain('0123')
  })
})

describe('what the hidden page leaves in cookies', () => {
  it('is read back as it was written, in at most the cookies the form has', () => {
    const found = lastTaskOf([conversation({ messages: [{ role: 'user', text: 'Lire la note, s\'il vous plaît: 日本語' }, { role: 'assistant', text: 'Fait.' }] })])
    const values = lastTaskValues(found)
    expect(values.length).toBeGreaterThan(0)
    expect(values.length).toBeLessThanOrEqual(LAST_TASK_PARTS)
    expect(parseLastTask(values)).toEqual(found)
  })

  it('fits every cookie in the size a cookie may have, even for the largest task', () => {
    const long = '日'.repeat(8000)
    const found = lastTaskOf([conversation({ messages: [{ role: 'user', text: long }, { role: 'assistant', text: long }] })])
    for (const value of lastTaskValues(found)) expect(value.length).toBeLessThanOrEqual(3000)
    expect(parseLastTask(lastTaskValues(found))).toEqual(found)
  })

  it('carries the counts per mode through the cookies, and reads back no more of them than the four modes with whole numbers', () => {
    const found = lastTaskOf([conversation({ tasks: [task({ modes: { manual: 4, edits: 1, plan: 2, auto: 7 } })] })])
    expect(parseLastTask(lastTaskValues(found))?.modes).toEqual({ manual: 4, edits: 1, plan: 2, auto: 7 })
    const json = (value: unknown): string[] => [Buffer.from(JSON.stringify(value)).toString('base64url')]
    const base = { state: 'done', message: 'm', answer: null, tokens: 5, steps: [] }
    expect(parseLastTask(json({ ...base, modes: { plan: 2, mine: 9, auto: -1, edits: 1.5, manual: '3' } }))?.modes).toEqual({ plan: 2 })
    for (const modes of [null, 'plan', 3, [1], {}]) expect(parseLastTask(json({ ...base, modes }))).not.toHaveProperty('modes')
    expect(parseLastTask(json(base))).not.toHaveProperty('modes')
  })

  it('fits the bound with the counts of the largest numbers a task can have', () => {
    const found = lastTaskOf([conversation({ tasks: [task({ modes: { manual: 999_999, edits: 999_999, plan: 999_999, auto: 999_999 } })] })])
    expect(bytes(JSON.stringify(found))).toBeLessThanOrEqual(MAX_INCLUDED_TASK_BYTES)
    expect(parseLastTask(lastTaskValues(found))).toEqual(found)
  })

  it('is no cookie at all for no task', () => {
    expect(lastTaskValues(null)).toEqual([])
    expect(parseLastTask([])).toBeNull()
  })

  it('is read from nothing else: a value that is not what the page writes is no task', () => {
    const good = lastTaskValues(lastTaskOf([conversation()]))
    expect(parseLastTask(good)).not.toBeNull()
    const json = (value: unknown): string[] => [Buffer.from(JSON.stringify(value)).toString('base64url')]
    for (const value of [
      ['not base64 at all!'],
      ['AAAA'],
      [`${good.join('')}x`],
      json({ state: 'done' }),
      json({ state: 'exploded', message: 'a', answer: null, tokens: 1, steps: [] }),
      json({ state: 'done', message: 5, answer: null, tokens: 1, steps: [] }),
      json({ state: 'done', message: 'a', answer: null, tokens: 1, steps: [{ tokens: 1, calls: [{ label: 'x', outcome: 'maybe' }] }] }),
      json([1, 2]),
      json(null)
    ]) expect(parseLastTask(value), JSON.stringify(value)).toBeNull()
  })

  it('reads each outcome word the page writes, and no other', () => {
    const json = (value: unknown): string[] => [Buffer.from(JSON.stringify(value)).toString('base64url')]
    const withOutcome = (outcome: unknown): unknown => ({ state: 'done', message: 'm', answer: null, tokens: 5, steps: [{ tokens: 1, calls: [{ label: 'x', outcome }] }] })
    for (const outcome of ['pending', 'ok', 'error', 'declined']) expect(parseLastTask(json(withOutcome(outcome)))?.steps[0]?.calls[0]?.outcome, outcome).toBe(outcome)
    for (const outcome of ['denied', 'refused', 'failed', 'Declined', 'declined ', '', 'constructor', '__proto__', 7, null, ['declined'], { declined: true }]) {
      expect(parseLastTask(json(withOutcome(outcome))), JSON.stringify(outcome)).toBeNull()
    }
  })

  it('reads no more than the page could have written: a word past the cap is cut, and so are the steps and the calls', () => {
    const json = (value: unknown): string[] => [Buffer.from(JSON.stringify(value)).toString('base64url')]
    const big = parseLastTask(json({ state: 'done', message: 'm'.repeat(9000), answer: 'a'.repeat(9000), tokens: 5, steps: Array.from({ length: 40 }, () => ({ tokens: 1, calls: Array.from({ length: 40 }, () => ({ label: 'l'.repeat(500), outcome: 'ok' })) })) }))
    expect(big).not.toBeNull()
    expect(bytes(JSON.stringify(big))).toBeLessThanOrEqual(MAX_INCLUDED_TASK_BYTES * 2)
    expect(big?.message.length).toBeLessThan(9000)
  })

  it('drops a member the page did not write', () => {
    const json = (value: unknown): string[] => [Buffer.from(JSON.stringify(value)).toString('base64url')]
    const read = parseLastTask(json({ state: 'done', message: 'm', answer: null, tokens: 5, steps: [], file: '/home/someone/secret.txt', extra: { a: 1 } }))
    expect(Object.keys(read ?? {})).toEqual(['state', 'message', 'answer', 'tokens', 'steps'])
  })
})
