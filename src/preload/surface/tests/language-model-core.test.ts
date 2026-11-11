// The sessions of `LanguageModel`: what availability() and create() ask and answer before and after a grant, how each option and each expected
// input is mapped or refused, the quota a conversation counts against, and what clone, append and destroy do. The page-facing objects built over
// them are ./language-model.test.ts's.
import { describe, expect, it } from 'vitest'
import { BUDGET_WORDS } from '../language-model-errors.js'
import { tokensOf } from '../language-model-usage.js'
import { LARGE, SMALL, TEXT_ONLY, WITH_IMAGES, image, readTurn, refusal, session, text, world } from './language-model-support.js'

describe('availability() before the site holds a grant', () => {
  it('answers downloadable, asks nothing and learns nothing, whether the person has a model or not', async () => {
    const without = world({ models: [] })
    const with_ = world({ models: [LARGE] })
    for (const w of [without, with_]) {
      expect(await w.core.availability(TEXT_ONLY)).toEqual({ ok: true, value: 'downloadable' })
      expect(w.requests, 'only the request that opens no question').toEqual([false])
      expect(w.modelsCalls, 'the list of models is not read').toBe(0)
    }
  })

  it('answers the same when the browser cannot answer the request at all', async () => {
    const w = world()
    w.requestError = refusal('unavailable', 'this browser cannot ask for a standard right now')
    expect(await w.core.availability(TEXT_ONLY)).toEqual({ ok: true, value: 'downloadable' })
  })

  it('answers the same for an input type that depends on the models, so a list with images cannot be told from one without', async () => {
    const w = world({ models: [SMALL] })
    expect(await w.core.availability(WITH_IMAGES)).toEqual({ ok: true, value: 'downloadable' })
  })

  it('answers unavailable for what no connection could ever meet, which depends on nothing the person has', async () => {
    const w = world()
    for (const options of [{ inputs: ['text', 'audio'], outputs: ['text'], tools: 0 }, { inputs: ['text'], outputs: ['audio'], tools: 0 }, { inputs: ['text'], outputs: ['text'], tools: 1 }]) {
      expect(await w.core.availability(options)).toEqual({ ok: true, value: 'unavailable' })
    }
    expect(w.requests).toEqual([])
  })
})

describe('availability() after the grant', () => {
  it('answers available when a connected model can take the input, and unavailable when none can or none answers', async () => {
    expect(await world({ held: true }).core.availability(TEXT_ONLY)).toEqual({ ok: true, value: 'available' })
    expect(await world({ held: true, models: [SMALL] }).core.availability(WITH_IMAGES)).toEqual({ ok: true, value: 'unavailable' })
    expect(await world({ held: true, models: [] }).core.availability(TEXT_ONLY)).toEqual({ ok: true, value: 'unavailable' })
    const failing = world({ held: true })
    failing.modelsError = refusal('unavailable', 'no provider can answer this call now')
    expect(await failing.core.availability(TEXT_ONLY)).toEqual({ ok: true, value: 'unavailable' })
  })
})

describe('create()', () => {
  it('without a click and without a grant is refused as NotAllowedError, and asks no question', async () => {
    const w = world({ activated: false })
    const made = await w.core.create(TEXT_ONLY, [])
    expect(made).toMatchObject({ ok: false, error: { name: 'NotAllowedError' } })
    expect(w.requests, 'the request that opens no question, and nothing after it').toEqual([false])
    expect(w.counts, 'counted as a session that needed a click, for the report').toEqual(['needs-click'])
  })

  it('with a click asks the question the browser asks for orivon.use, and the person\'s yes opens a session', async () => {
    const w = world()
    const made = await w.core.create(TEXT_ONLY, [])
    expect(made).toEqual({ ok: true, value: { id: 1, usage: 0, quota: LARGE.contextTokens } })
    expect(w.requests).toEqual([false, true])
    expect(w.counts).toEqual(['session'])
  })

  it('with a click is refused as NotAllowedError, in the browser\'s words, when the person says Not now, and when they said it before', async () => {
    const w = world()
    w.requestError = undefined
    w.allow = [null]
    expect(await w.core.create(TEXT_ONLY, [])).toMatchObject({ ok: false, error: { name: 'NotAllowedError' } })
    expect(w.counts, 'counted as declined, for the report').toEqual(['declined'])
    const declined = world()
    const words = 'the request was declined'
    ;(declined as { allow: unknown }).allow = undefined
    declined.requestError = refusal('denied', words)
    expect(await declined.core.create(TEXT_ONLY, [])).toEqual({ ok: false, error: { name: 'NotAllowedError', message: words } })
    expect(declined.counts, 'a refusal the browser gives for an earlier Not now is declined too').toEqual(['declined'])
  })

  it('with the grant held needs no click and asks no question', async () => {
    const w = world({ held: true, activated: false })
    expect(await w.core.create(TEXT_ONLY, [])).toMatchObject({ ok: true })
    expect(w.requests).toEqual([false])
  })

  it('takes the quota from the first listed model that can take the input, and the images the options expect pick a model that has them', async () => {
    const w = world({ held: true, models: [SMALL, LARGE] })
    expect(await w.core.create(TEXT_ONLY, [])).toMatchObject({ ok: true, value: { quota: SMALL.contextTokens } })
    expect(await w.core.create(WITH_IMAGES, [])).toMatchObject({ ok: true, value: { quota: LARGE.contextTokens } })
  })

  it('refuses as NotSupportedError what no model can meet, before it asks anything: audio in, other output, tools', async () => {
    const w = world()
    for (const options of [{ inputs: ['audio'], outputs: ['text'], tools: 0 }, { inputs: ['text'], outputs: ['image'], tools: 0 }, { inputs: ['text'], outputs: ['text'], tools: 2 }]) {
      expect(await w.core.create(options, [])).toMatchObject({ ok: false, error: { name: 'NotSupportedError' } })
    }
    expect(w.requests).toEqual([])
  })

  it('refuses as NotSupportedError images when no connected model has them, and an image among the initial prompts counts as expected', async () => {
    const w = world({ held: true, models: [SMALL] })
    expect(await w.core.create(WITH_IMAGES, [])).toMatchObject({ ok: false, error: { name: 'NotSupportedError' } })
    expect(await w.core.create(TEXT_ONLY, [image()])).toMatchObject({ ok: false, error: { name: 'NotSupportedError' } })
  })

  it('takes the system prompt first and the rest as the initial conversation, and counts them against the quota', async () => {
    const w = world({ held: true })
    const made = await w.core.create(TEXT_ONLY, [text('Be brief.', 'system'), text('Hi'), text('Hello', 'assistant')])
    expect(made).toMatchObject({ ok: true })
    const id = (made as { value: { id: number } }).value.id
    expect((made as { value: { usage: number } }).value.usage).toBeGreaterThan(0)
    await readTurn(w.core.turn(id, [text('Question')]))
    expect(w.streams[0]?.request).toEqual({
      model: LARGE.id,
      instructions: 'Be brief.',
      input: [{ role: 'user', parts: [{ type: 'text', text: 'Hi' }] }, { role: 'assistant', parts: [{ type: 'text', text: 'Hello' }] }, { role: 'user', parts: [{ type: 'text', text: 'Question' }] }]
    })
  })

  it('rejects initial prompts the model\'s context cannot hold with a quota error that says how many and how large, and opens no session', async () => {
    const w = world({ held: true, models: [SMALL] })
    const made = await w.core.create(TEXT_ONLY, [text('x'.repeat(5_000))])
    expect(made).toMatchObject({ ok: false, error: { name: 'QuotaExceededError', quota: SMALL.contextTokens } })
    expect((made as { error: { requested: number } }).error.requested).toBeGreaterThan(SMALL.contextTokens)
    expect(w.counts).toEqual([])
  })
})

describe('a session\'s prompt', () => {
  it('sends the conversation as respond takes it, answers the text pieces in order and keeps the pair', async () => {
    const w = world({ held: true })
    const id = await session(w)
    const first = await readTurn(w.core.turn(id, [text('First')]))
    expect(first.pieces).toEqual(['Hello', ', world'])
    expect(first.last).toMatchObject({ ok: true, value: { done: true } })
    await readTurn(w.core.turn(id, [text('Second')]))
    expect(w.streams[1]?.request.input).toEqual([
      { role: 'user', parts: [{ type: 'text', text: 'First' }] },
      { role: 'assistant', parts: [{ type: 'text', text: 'Hello, world' }] },
      { role: 'user', parts: [{ type: 'text', text: 'Second' }] }
    ])
    expect(w.counts).toEqual(['session', 'answered', 'answered'])
  })

  it('leaves out of the answer what is not text: reasoning, usage and tool calls', async () => {
    const w = world({ held: true })
    w.scripts = [{ items: [{ type: 'reasoning', text: 'hmm' }, { type: 'text', text: 'A' }, { type: 'usage', usage: {} }, { type: 'toolCall', id: 'x', name: 'y', arguments: '{}' }, { type: 'text', text: 'B' }] }]
    expect((await readTurn(w.core.turn(await session(w), [text('q')]))).pieces).toEqual(['A', 'B'])
  })

  it('counts the conversation as usage, and a longer one counts more', async () => {
    const w = world({ held: true })
    const id = await session(w)
    const a = await readTurn(w.core.turn(id, [text('short')]))
    const b = await readTurn(w.core.turn(id, [text('a much longer question '.repeat(20))]))
    expect((a.last as { value: { usage: number } }).value.usage).toBeGreaterThan(0)
    expect((b.last as { value: { usage: number } }).value.usage).toBeGreaterThan((a.last as { value: { usage: number } }).value.usage + 100)
  })

  it('rejects an input larger than the quota with the quota error before anything is sent, and keeps the conversation as it was', async () => {
    const w = world({ held: true, models: [SMALL] })
    const id = await session(w)
    const turn = await readTurn(w.core.turn(id, [text('y'.repeat(6_000))]))
    expect(turn.last).toMatchObject({ ok: false, error: { name: 'QuotaExceededError', quota: SMALL.contextTokens } })
    expect(w.streams, 'nothing was sent').toEqual([])
    expect(w.counts).toEqual(['session', 'quota'])
    expect((await readTurn(w.core.turn(id, [text('ok')]))).last).toMatchObject({ ok: true })
  })

  it('drops the oldest turns, after the initial prompts, when a new one needs room, and says so', async () => {
    const w = world({ held: true, models: [SMALL] })
    const id = await session(w, [text('pinned initial')])
    for (const prompt of ['one '.repeat(100), 'two '.repeat(100)]) await readTurn(w.core.turn(id, [text(prompt)]))
    const third = await readTurn(w.core.turn(id, [text('three '.repeat(100))]))
    expect(third.last).toMatchObject({ ok: true, value: { overflowed: true } })
    const sent = JSON.stringify(w.streams.at(-1)?.request.input)
    expect(sent).toContain('pinned initial')
    expect(sent).toContain('three')
    expect(sent, 'the oldest pair went').not.toContain('one one')
  })

  it('tells a spent daily budget in words of the site\'s own limit, with no number, and every other refusal in the browser\'s words', async () => {
    const w = world({ held: true })
    const id = await session(w)
    w.scripts = [{ items: [refusal('limit', 'the daily budget for this is spent', 'budget') as unknown as Error] }]
    const spent = await readTurn(w.core.turn(id, [text('q')]))
    expect(spent.last).toEqual({ ok: false, error: { name: 'NotAllowedError', message: BUDGET_WORDS } })
    expect(BUDGET_WORDS).not.toMatch(/\d/)
    w.scripts = [{ items: [refusal('unavailable', 'no provider can answer this call now') as unknown as Error] }]
    expect((await readTurn(w.core.turn(id, [text('q')]))).last).toEqual({ ok: false, error: { name: 'UnknownError', message: 'no provider can answer this call now' } })
    w.scripts = [{ items: [refusal('internal', '/home/person/.config/key sk-123') as unknown as Error] }]
    const fault = await readTurn(w.core.turn(id, [text('q')]))
    expect(JSON.stringify(fault.last)).not.toMatch(/home|sk-123/)
    expect(w.counts.filter((count) => count === 'budget')).toHaveLength(1)
    expect(w.counts.filter((count) => count === 'failed')).toHaveLength(2)
  })

  it('answers NotReadableError when the model declined and AbortError when its call was cancelled, and keeps neither in the conversation', async () => {
    const w = world({ held: true })
    const id = await session(w)
    w.scripts = [{ items: [{ type: 'text', text: 'no' }], final: { stopReason: 'refused', usage: {} } }]
    expect((await readTurn(w.core.turn(id, [text('q')]))).last).toMatchObject({ ok: false, error: { name: 'NotReadableError' } })
    w.scripts = [{ items: [], final: { stopReason: 'cancelled', usage: {} } }]
    expect((await readTurn(w.core.turn(id, [text('q')]))).last).toMatchObject({ ok: false, error: { name: 'AbortError' } })
    await readTurn(w.core.turn(id, [text('after')]))
    expect(JSON.stringify(w.streams.at(-1)?.request.input)).not.toContain('"q"')
  })

  it('stops at once when cancelled, tells a read still waiting AbortError, reaches the stream, and lets the next prompt run', async () => {
    const w = world({ held: true })
    const id = await session(w)
    const turn = w.core.turn(id, [text('long')])
    expect(await turn.next()).toMatchObject({ ok: true, value: { done: false } })
    turn.cancel()
    expect(await turn.next()).toMatchObject({ ok: false, error: { name: 'AbortError' } })
    expect(w.streams[0]?.cancelled).toBe(true)
    expect(w.counts).toContain('aborted')
    expect((await readTurn(w.core.turn(id, [text('next')]))).last).toMatchObject({ ok: true })
    expect(JSON.stringify(w.streams[1]?.request.input), 'the cancelled pair was not kept').not.toContain('long')
  })

  it('runs prompts of one session one at a time, in the order asked', async () => {
    const w = world({ held: true })
    const id = await session(w)
    const first = w.core.turn(id, [text('one')])
    const second = w.core.turn(id, [text('two')])
    const secondRead = readTurn(second)
    expect(await first.next()).toMatchObject({ ok: true, value: { done: false } })
    await Promise.resolve()
    expect(w.streams, 'the second waits for the first').toHaveLength(1)
    await readTurn(first)
    await secondRead
    expect(w.streams).toHaveLength(2)
    expect(JSON.stringify(w.streams[1]?.request.input)).toContain('Hello, world')
  })
})

describe('append, measure, clone and destroy', () => {
  it('append adds a message without sending anything, and the next prompt carries it', async () => {
    const w = world({ held: true })
    const id = await session(w)
    const before = (await w.core.create(TEXT_ONLY, [])) as { value: { usage: number } }
    const appended = await w.core.append(id, [text('Context the model should know')])
    expect(appended).toMatchObject({ ok: true })
    expect((appended as { value: { usage: number } }).value.usage).toBeGreaterThan(before.value.usage)
    expect(w.streams).toEqual([])
    await readTurn(w.core.turn(id, [text('q')]))
    expect(JSON.stringify(w.streams[0]?.request.input)).toContain('Context the model should know')
  })

  it('append refuses an image on a model without images, and an input past the quota', async () => {
    const w = world({ held: true, models: [SMALL] })
    const id = await session(w)
    expect(await w.core.append(id, [image()])).toMatchObject({ ok: false, error: { name: 'NotSupportedError' } })
    expect(await w.core.append(id, [text('z'.repeat(5_000))])).toMatchObject({ ok: false, error: { name: 'QuotaExceededError' } })
  })

  it('measure counts an input against nothing and sends nothing; a longer input counts more', async () => {
    const w = world({ held: true })
    const id = await session(w)
    const short = w.core.measure(id, [text('hi')])
    const long = w.core.measure(id, [text('hi '.repeat(500))])
    expect(short).toMatchObject({ ok: true })
    expect((long as { value: number }).value).toBeGreaterThan((short as { value: number }).value * 50)
    expect(w.streams).toEqual([])
  })

  it('clone copies the conversation and the quota, and the two go their own ways', async () => {
    const w = world({ held: true })
    const id = await session(w, [text('start')])
    await readTurn(w.core.turn(id, [text('shared')]))
    const copy = w.core.clone(id)
    expect(copy).toMatchObject({ ok: true, value: { quota: LARGE.contextTokens } })
    expect((copy as { value: { usage: number } }).value.usage, 'the copy holds what the original held').toBeGreaterThan(tokensOf(undefined, [text('start')]))
    const cloneId = (copy as { value: { id: number } }).value.id
    expect(cloneId).not.toBe(id)
    await w.core.append(cloneId, [text('only in the clone')])
    await readTurn(w.core.turn(id, [text('original')]))
    expect(JSON.stringify(w.streams.at(-1)?.request.input)).toContain('shared')
    expect(JSON.stringify(w.streams.at(-1)?.request.input)).not.toContain('only in the clone')
    await readTurn(w.core.turn(cloneId, [text('copy')]))
    expect(JSON.stringify(w.streams.at(-1)?.request.input)).toContain('only in the clone')
    expect(JSON.stringify(w.streams.at(-1)?.request.input), 'the copy sends the history it copied').toContain('shared')
    expect(JSON.stringify(w.streams.at(-1)?.request.input)).toContain('start')
    expect(JSON.stringify(w.streams.at(-1)?.request.input)).not.toContain('original')
    expect(w.counts.filter((count) => count === 'session')).toHaveLength(2)
  })

  it('destroy aborts what runs, refuses more on that session and on a clone of it, and leaves other sessions alone', async () => {
    const w = world({ held: true })
    const id = await session(w)
    const other = await session(w)
    const running = w.core.turn(id, [text('q')])
    expect(await running.next()).toMatchObject({ ok: true })
    const queued = w.core.turn(id, [text('queued')])
    w.core.destroy(id)
    expect(await running.next()).toMatchObject({ ok: false, error: { name: 'AbortError' } })
    expect(await queued.next()).toMatchObject({ ok: false, error: { name: 'AbortError' } })
    expect(w.streams).toHaveLength(1)
    expect(w.streams[0]?.cancelled).toBe(true)
    expect(await readTurn(w.core.turn(id, [text('more')]))).toMatchObject({ last: { ok: false, error: { name: 'InvalidStateError' } } })
    expect(w.core.clone(id)).toMatchObject({ ok: false, error: { name: 'InvalidStateError' } })
    expect(w.core.measure(id, [text('x')])).toMatchObject({ ok: false, error: { name: 'InvalidStateError' } })
    expect(await w.core.append(id, [text('x')])).toMatchObject({ ok: false, error: { name: 'InvalidStateError' } })
    expect((await readTurn(w.core.turn(other, [text('still works')]))).last).toMatchObject({ ok: true })
  })
})
