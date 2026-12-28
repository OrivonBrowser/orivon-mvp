// `LanguageModel` as a page holds it: the shape of the interface, what create() and availability() read from the options a page passes, what a prompt
// is made of, the errors a page catches, and the events. The sessions underneath are ./language-model-core.test.ts's.
import { describe, expect, it } from 'vitest'
import { BUDGET_WORDS } from '../language-model-errors.js'
import { LARGE, SMALL, refusal, world } from './language-model-support.js'
import { pageWith } from './language-model-page.js'
import type { Session } from './language-model-page.js'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

async function caught (promise: Promise<unknown> | (() => unknown)): Promise<{ name: string, message: string, error: unknown }> {
  try {
    await (typeof promise === 'function' ? promise() : promise)
  } catch (error) {
    const { name, message } = error as Error
    return { name, message, error }
  }
  throw new Error('it did not reject')
}
async function open (options?: unknown, held = true) {
  const page = pageWith({ w: world({ held }) })
  return { ...page, session: await page.LanguageModel.create(options) }
}
const drain = async (stream: ReadableStream<string>): Promise<string[]> => {
  const pieces: string[] = []
  for await (const piece of stream) pieces.push(piece)
  return pieces
}

describe('the interface', () => {
  it('is defined writable and configurable, not enumerable, with create and availability and no params', () => {
    const page = pageWith()
    expect(Object.getOwnPropertyDescriptor(page.target, 'LanguageModel')).toMatchObject({ writable: true, configurable: true, enumerable: false })
    expect(typeof page.LanguageModel.create).toBe('function')
    expect(typeof page.LanguageModel.availability).toBe('function')
    expect('params' in page.LanguageModel).toBe(false)
    expect(Object.prototype.toString.call(page.LanguageModel.prototype)).toBe('[object LanguageModel]')
  })

  it('has no public constructor, and a session is an EventTarget and an instance of it', async () => {
    const { LanguageModel, session } = await open()
    expect(() => new LanguageModel()).toThrow(TypeError)
    expect(session).toBeInstanceOf(LanguageModel)
    expect(session).toBeInstanceOf(EventTarget)
  })

  it('refuses a method called on something that is not a session', async () => {
    const { LanguageModel } = await open()
    const prompt = (LanguageModel.prototype.prompt as unknown) as (input: string) => Promise<string>
    expect((await caught(prompt.call({}, 'hi'))).name).toBe('TypeError')
  })
})

describe('availability()', () => {
  it('answers the same constant before the grant whatever is connected, and with any options that depend on the models', async () => {
    const without = pageWith({ w: world({ held: false, models: [] }) })
    const with_ = pageWith({ w: world({ held: false, models: [LARGE] }) })
    for (const page of [without, with_]) {
      expect(await page.LanguageModel.availability()).toBe('downloadable')
      expect(await page.LanguageModel.availability({ expectedInputs: [{ type: 'image' }] })).toBe('downloadable')
      expect(await page.LanguageModel.availability({ expectedInputs: [{ type: 'text', languages: ['en', 'ja'] }], temperature: 1, topK: 3 })).toBe('downloadable')
    }
  })

  it('answers unavailable for an input no model takes, and available after the grant when one answers', async () => {
    const page = pageWith({ w: world({ held: true }) })
    expect(await page.LanguageModel.availability({ expectedInputs: [{ type: 'audio' }] })).toBe('unavailable')
    expect(await page.LanguageModel.availability()).toBe('available')
    expect(await pageWith({ w: world({ held: true, models: [] }) }).LanguageModel.availability()).toBe('unavailable')
  })

  it('throws what the specification says for options that are not options', async () => {
    const { LanguageModel } = pageWith()
    expect((await caught(LanguageModel.availability('text'))).name).toBe('TypeError')
    expect((await caught(LanguageModel.availability({ expectedInputs: 'text' }))).name).toBe('TypeError')
    expect((await caught(LanguageModel.availability({ expectedInputs: [{ type: 'smell' }] }))).name).toBe('TypeError')
    expect((await caught(LanguageModel.availability({ expectedInputs: [{ type: 'text', languages: ['not a tag'] }] }))).name).toBe('RangeError')
  })
})

describe('create()', () => {
  it('without a click rejects NotAllowedError, as a DOMException, and asks no question', async () => {
    const page = pageWith({ w: world({ held: false, activated: false }) })
    const failure = await caught(page.LanguageModel.create())
    expect(failure.error).toBeInstanceOf(DOMException)
    expect(failure.name).toBe('NotAllowedError')
    expect(page.w.requests).toEqual([false])
  })

  it('with a click asks, and the person\'s yes opens a session whose quota is the chosen model\'s context', async () => {
    const page = pageWith({ w: world({ held: false, activated: true }) })
    const session = await page.LanguageModel.create()
    expect(page.w.requests).toEqual([false, true])
    expect(session.inputQuota).toBe(LARGE.contextTokens)
    expect(session.contextWindow).toBe(LARGE.contextTokens)
    expect(session.inputUsage).toBe(0)
  })

  it('rejects with NotSupportedError what no model can meet, and says nothing of the person\'s models', async () => {
    const page = pageWith({ w: world({ held: true, models: [SMALL] }) })
    for (const options of [{ expectedInputs: [{ type: 'audio' }] }, { expectedOutputs: [{ type: 'image' }] }, { tools: [{ name: 'x', description: 'y', inputSchema: {} }] }, { expectedInputs: [{ type: 'image' }] }]) {
      const failure = await caught(page.LanguageModel.create(options))
      expect(failure.error).toBeInstanceOf(DOMException)
      expect(failure.name).toBe('NotSupportedError')
      expect(failure.message).not.toMatch(/claude|small|large|model id/i)
    }
  })

  it('ignores temperature and topK, which the specification leaves to the browser on a web page, and hands a monitor a target that never reports progress', async () => {
    let seen: EventTarget | undefined
    const events: Event[] = []
    const { session } = await open({
      temperature: 0.2,
      topK: 5,
      samplingMode: 'balanced',
      monitor: (target: EventTarget) => { seen = target; target.addEventListener('downloadprogress', (event) => events.push(event)) }
    })
    expect(seen).toBeInstanceOf(EventTarget)
    expect(events).toEqual([])
    expect(await session.prompt('hi')).toBe('Hello, world')
  })

  it('rejects with what a monitor throws, and with TypeError for a monitor that is not a function', async () => {
    const page = pageWith()
    const boom = new Error('boom')
    expect((await caught(page.LanguageModel.create({ monitor: () => { throw boom } }))).error).toBe(boom)
    expect((await caught(page.LanguageModel.create({ monitor: 'x' }))).name).toBe('TypeError')
  })

  it('rejects with the signal\'s reason when it has fired, and ends the session when it fires later', async () => {
    const page = pageWith()
    const early = new AbortController()
    early.abort()
    expect((await caught(page.LanguageModel.create({ signal: early.signal }))).name).toBe('AbortError')
    const later = new AbortController()
    const session = await page.LanguageModel.create({ signal: later.signal })
    later.abort()
    expect((await caught(session.prompt('hi'))).name).toBe('InvalidStateError')
  })

  it('maps the initial prompts: the system prompt first, then the conversation, as the specification orders them', async () => {
    const page = pageWith()
    const session = await page.LanguageModel.create({ initialPrompts: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }] })
    await session.prompt('Next')
    expect(page.w.streams[0]?.request).toMatchObject({ instructions: 'Be brief.', input: [{ role: 'user' }, { role: 'assistant' }, { role: 'user' }] })
  })

  it('rejects with TypeError a system prompt that is not first, with NotSupportedError an assistant message with an image or a prefix to continue, and with TypeError content that is neither text nor image', async () => {
    const page = pageWith()
    const create = async (initialPrompts: unknown) => (await caught(page.LanguageModel.create({ initialPrompts }))).name
    expect(await create([{ role: 'user', content: 'x' }, { role: 'system', content: 'y' }])).toBe('TypeError')
    expect(await create([{ role: 'assistant', content: [{ type: 'image', value: new Blob([PNG]) }] }])).toBe('NotSupportedError')
    expect(await create([{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y', prefix: true }])).toBe('NotSupportedError')
    expect(await create([{ role: 'user', content: [{ type: 'smell', value: 'x' }] }])).toBe('TypeError')
    expect(await create([{ role: 'robot', content: 'x' }])).toBe('TypeError')
    expect(await create('x')).toBe('TypeError')
    expect(await create([{ type: 'text', value: 'content is not a message' }])).toBe('TypeError')
  })

  it('rejects initial prompts the context cannot hold with a QuotaExceededError that carries the numbers', async () => {
    const page = pageWith({ w: world({ held: true, models: [SMALL] }) })
    const failure = await caught(page.LanguageModel.create({ initialPrompts: [{ role: 'user', content: 'x'.repeat(5_000) }] }))
    expect(failure.name).toBe('QuotaExceededError')
    expect(failure.error).toMatchObject({ quota: SMALL.contextTokens })
    expect((failure.error as { requested: number }).requested).toBeGreaterThan(SMALL.contextTokens)
  })

  it('takes an image as a Blob or as bytes, sniffs what it is, and rejects what is none of PNG, JPEG, WebP or GIF', async () => {
    const page = pageWith()
    const session = await page.LanguageModel.create({ expectedInputs: [{ type: 'image' }] })
    await session.prompt([{ role: 'user', content: [{ type: 'text', value: 'see' }, { type: 'image', value: new Blob([PNG]) }, { type: 'image', value: PNG }] }])
    const parts = (page.w.streams[0]?.request.input as Array<{ parts: Array<{ type: string, mediaType?: string }> }>)[0]?.parts
    expect(parts?.map((part) => part.type === 'image' ? part.mediaType : part.type)).toEqual(['text', 'image/png', 'image/png'])
    const bad = await caught(session.prompt([{ role: 'user', content: [{ type: 'image', value: new Uint8Array([1, 2, 3]) }] }]))
    expect(bad.name).toBe('EncodingError')
    expect((await caught(session.prompt([{ role: 'user', content: [{ type: 'image', value: new Blob([new Uint8Array(1_048_577)]) }] }]))).name).toBe('QuotaExceededError')
  })
})

describe('a session', () => {
  it('answers prompt() with the text, for a string, for messages and for content', async () => {
    const { session, w } = await open()
    expect(await session.prompt('hi')).toBe('Hello, world')
    expect(await session.prompt([{ role: 'user', content: 'again' }])).toBe('Hello, world')
    expect(await session.prompt([{ type: 'text', value: 'content only' }])).toBe('Hello, world')
    expect(w.streams).toHaveLength(3)
  })

  it('answers promptStreaming() as a stream of the pieces in order, and the stream can be cancelled', async () => {
    const { session, w } = await open()
    expect(await drain(session.promptStreaming('hi'))).toEqual(['Hello', ', world'])
    const reader = session.promptStreaming('again').getReader()
    expect((await reader.read()).value).toBe('Hello')
    await reader.cancel()
    expect(w.streams[1]?.cancelled).toBe(true)
    expect(await session.prompt('after')).toBe('Hello, world')
  })

  it('rejects with the signal\'s reason when it fires during a prompt, and stops the stream behind it', async () => {
    const { session, w } = await open()
    const controller = new AbortController()
    const pending = session.promptStreaming('hi', { signal: controller.signal })
    const reader = pending.getReader()
    await reader.read()
    controller.abort(new Error('stop it'))
    await expect(reader.read()).rejects.toThrow('stop it')
    expect(w.streams[0]?.cancelled).toBe(true)
  })

  it.each(['prompt', 'promptStreaming'] as const)('sends nothing for a %s() withdrawn in the same tick, and the next one is answered', { timeout: 3_000 }, async (how) => {
    const { session, w } = await open()
    const controller = new AbortController()
    const asked = how === 'prompt'
      ? session.prompt('hi', { signal: controller.signal })
      : drain(session.promptStreaming('hi', { signal: controller.signal }))
    controller.abort(new Error('changed my mind'))
    await expect(asked).rejects.toThrow('changed my mind')
    expect(w.streams).toEqual([])
    expect(await session.prompt('after')).toBe('Hello, world')
    await session.append('and more')
  })

  it('sends nothing for a stream cancelled while its input was still being read, and the next prompt is answered', { timeout: 3_000 }, async () => {
    const { session, w } = await open({ expectedInputs: [{ type: 'image' }] })
    let read = (): void => {}
    const reading = new Promise<void>((resolve) => { read = resolve })
    class SlowBlob extends Blob {
      override async arrayBuffer (): Promise<ArrayBuffer> { await reading; return await super.arrayBuffer() }
    }
    const reader = session.promptStreaming([{ type: 'image', value: new SlowBlob([PNG], { type: 'image/png' }) }]).getReader()
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    await reader.cancel()
    read()
    // Long enough for the abandoned input to have been read, were anything still waiting for it.
    await new Promise((resolve) => { setTimeout(resolve, 20) })
    expect(w.streams).toEqual([])
    expect(await session.prompt('after')).toBe('Hello, world')
    expect(w.streams).toHaveLength(1)
  })

  it('adds nothing for an append() withdrawn while its input was being read', async () => {
    const { session } = await open()
    const controller = new AbortController()
    const added = session.append('do not keep', { signal: controller.signal })
    controller.abort(new Error('no'))
    await expect(added).rejects.toThrow('no')
    expect(session.inputUsage).toBe(0)
  })

  it('counts usage as the conversation grows, against the quota, and measureInputUsage counts an input without sending it', async () => {
    const { session, w } = await open()
    expect(session.inputUsage).toBe(0)
    await session.prompt('a question that takes some tokens')
    expect(session.inputUsage).toBeGreaterThan(5)
    expect(session.contextUsage).toBe(session.inputUsage)
    const short = await session.measureInputUsage('hi')
    const long = await session.measureInputUsage('hi '.repeat(400))
    expect(long).toBeGreaterThan(short * 50)
    expect(w.streams).toHaveLength(1)
  })

  it('rejects an input too long for the quota with QuotaExceededError before anything is sent, and the session goes on', async () => {
    const page = pageWith({ w: world({ held: true, models: [SMALL] }) })
    const session = await page.LanguageModel.create()
    const failure = await caught(session.prompt('y'.repeat(6_000)))
    expect(failure.name).toBe('QuotaExceededError')
    expect(failure.error).toMatchObject({ quota: SMALL.contextTokens })
    expect(page.w.streams).toEqual([])
    expect(await session.prompt('fine')).toBe('Hello, world')
  })

  it('tells a spent daily budget as NotAllowedError in words of the site\'s own limit, with no number, and every other refusal with the name and words it has', async () => {
    const { session, w } = await open()
    w.scripts = [{ items: [refusal('limit', 'the daily budget for this is spent', 'budget') as unknown as Error] }]
    const spent = await caught(session.prompt('hi'))
    expect(spent.error).toBeInstanceOf(DOMException)
    expect([spent.name, spent.message]).toEqual(['NotAllowedError', BUDGET_WORDS])
    expect(spent.message).not.toMatch(/\d/)
    w.scripts = [{ items: [refusal('unavailable', 'no provider can answer this call now') as unknown as Error] }]
    const other = await caught(session.prompt('hi'))
    expect([other.name, other.message]).toEqual(['UnknownError', 'no provider can answer this call now'])
  })

  it('rejects a response constraint with NotSupportedError, and omitResponseConstraintInput without one with TypeError', async () => {
    const { session, w } = await open()
    expect((await caught(session.prompt('hi', { responseConstraint: { type: 'object' } }))).name).toBe('NotSupportedError')
    expect((await caught(session.prompt('hi', { omitResponseConstraintInput: true }))).name).toBe('TypeError')
    expect(w.streams).toEqual([])
  })

  it('append adds without sending anything, and the next prompt carries it', async () => {
    const { session, w } = await open()
    await session.append([{ role: 'user', content: 'remember the colour is blue' }])
    expect(w.streams).toEqual([])
    expect(session.inputUsage).toBeGreaterThan(0)
    await session.prompt('what colour')
    expect(JSON.stringify(w.streams[0]?.request.input)).toContain('colour is blue')
  })

  it('clone copies the conversation and goes its own way, and a clone of a destroyed session rejects', async () => {
    const { session, w, LanguageModel } = await open()
    await session.prompt('shared')
    const copy = await session.clone()
    expect(copy).toBeInstanceOf(LanguageModel)
    expect(copy.inputQuota).toBe(session.inputQuota)
    expect(copy.inputUsage).toBe(session.inputUsage)
    await copy.append('only mine')
    await session.prompt('original')
    expect(JSON.stringify(w.streams.at(-1)?.request.input)).not.toContain('only mine')
    session.destroy()
    expect((await caught(session.clone())).name).toBe('InvalidStateError')
    expect(await copy.prompt('still')).toBe('Hello, world')
  })

  it('destroy() aborts a prompt that runs, with AbortError, and refuses more', async () => {
    const { session, w } = await open()
    const reader = session.promptStreaming('hi').getReader()
    await reader.read()
    session.destroy()
    await expect(reader.read()).rejects.toMatchObject({ name: 'AbortError' })
    expect(w.streams[0]?.cancelled).toBe(true)
    expect((await caught(session.prompt('more'))).name).toBe('InvalidStateError')
    expect((await caught(session.append('more'))).name).toBe('InvalidStateError')
    expect((await caught(session.measureInputUsage('more'))).name).toBe('InvalidStateError')
  })

  it('fires contextoverflow, and oncontextoverflow, when older turns made way', async () => {
    const page = pageWith({ w: world({ held: true, models: [SMALL] }) })
    const session = await page.LanguageModel.create()
    let handled = 0
    let listened = 0
    session.oncontextoverflow = () => { handled += 1 }
    session.addEventListener('contextoverflow', () => { listened += 1 })
    for (const text of ['one '.repeat(100), 'two '.repeat(100), 'three '.repeat(100)]) await session.prompt(text)
    expect([handled, listened]).toEqual([1, 1])
    session.oncontextoverflow = null
    expect(session.oncontextoverflow).toBeNull()
  })
})

describe('who may call it', () => {
  it('refuses every entry point to a caller that is not the page\'s own script, and sends nothing', async () => {
    const mine = pageWith({ w: world({ held: true }) })
    const session: Session = await mine.LanguageModel.create()
    const refused = pageWith({ w: mine.w, callerIsPage: () => false })
    const other = refused.LanguageModel
    expect((await caught(other.create())).name).toBe('NotAllowedError')
    expect((await caught(other.availability())).name).toBe('NotAllowedError')
    const requests = mine.w.requests.length
    const asRefused = Object.create(other.prototype) as Session
    for (const call of [() => other.prototype.prompt.call(asRefused, 'x'), () => other.prototype.append.call(asRefused, 'x'), () => other.prototype.measureInputUsage.call(asRefused, 'x'), () => other.prototype.clone.call(asRefused)]) {
      expect((await caught(call())).name).toBe('NotAllowedError')
    }
    expect((await caught(() => other.prototype.promptStreaming.call(asRefused, 'x'))).name).toBe('NotAllowedError')
    expect((await caught(() => other.prototype.destroy.call(asRefused))).name).toBe('NotAllowedError')
    expect(mine.w.requests.length).toBe(requests)
    expect(mine.w.streams).toEqual([])
    expect(session.inputQuota).toBeGreaterThan(0)
  })

  it('refuses everything when the page-caller check is missing', async () => {
    const page = pageWith({ slot: false })
    expect((await caught(page.LanguageModel.create())).name).toBe('NotAllowedError')
    expect((await caught(page.LanguageModel.availability())).name).toBe('NotAllowedError')
    expect(page.w.requests).toEqual([])
  })
})
