// The one list of models a site is offered, made of the lists of every connection that answers: a model offered twice is one entry with the least
// of what the connections allow, a model the catalogue does not know has an id of its own per site, and nothing in an entry says who offers it.
import { describe, expect, it } from 'vitest'
import { MAX_LISTED, SHOW_OWN_NAME_OF_UNKNOWN_MODELS, listFor, rawIdOf, unknownName } from '../site-listing.js'
import type { ModelEntry, Source } from '../site-listing.js'

const KEY = new Uint8Array(32).fill(7)
const SITE = { caller: 'https://bisq.eth', key: KEY }
const GPT = { id: 'gpt-5', name: 'GPT-5' }
const SONNET = { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' }

type Listing = ModelEntry & { readonly known?: unknown }
const model = (id: string, over: Partial<Listing> = {}): Listing => ({ id, name: `${id} as the service names it`, contextTokens: 200_000, outputTokens: 64_000, tools: true, images: true, ...over })
const source = (id: string, entries: readonly Listing[]): Source => ({ id, entries })

describe('the models of several connections as one list', () => {
  it('lists a model two connections say is one once, under the maker\'s id and name, with the least of what they allow', () => {
    const key = source('model-aaaaaaaaaaaa', [model('gpt-5', { known: GPT, contextTokens: 400_000, outputTokens: 128_000, tools: true, images: true })])
    const aggregator = source('model-bbbbbbbbbbbb', [model('openai/gpt-5', { known: GPT, contextTokens: 128_000, outputTokens: 32_000, tools: true, images: false })])
    const listed = listFor(SITE, [key, aggregator])
    expect(listed.map((each) => each.entry)).toEqual([{ id: 'gpt-5', name: 'GPT-5', contextTokens: 128_000, outputTokens: 32_000, tools: true, images: false }])
  })

  it('gives the same limits whichever connection is first', () => {
    const a = source('model-aaaaaaaaaaaa', [model('gpt-5', { known: GPT, contextTokens: 400_000, tools: false }), model('gpt-5-unrelated')])
    const b = source('model-bbbbbbbbbbbb', [model('openai/gpt-5', { known: { id: 'gpt-5', name: 'GPT 5' }, contextTokens: 128_000, outputTokens: 32_000 })])
    const forward = listFor(SITE, [a, b]).map((each) => each.entry)
    const reversed = listFor(SITE, [b, a]).map((each) => each.entry)
    expect(reversed.find((entry) => entry.id === 'gpt-5')).toEqual(forward.find((entry) => entry.id === 'gpt-5'))
    expect(forward.find((entry) => entry.id === 'gpt-5')).toMatchObject({ contextTokens: 128_000, outputTokens: 32_000, tools: false })
    expect(reversed.map((entry) => entry.id).sort()).toEqual(forward.map((entry) => entry.id).sort())
  })

  it('takes what a provider says a model is over the id and name it lists it by', () => {
    const aggregator = source('model-bbbbbbbbbbbb', [model('anthropic/claude-sonnet-5.5', { known: SONNET })])
    const program = source('model-c1a0de0c0de0', [model('sonnet', { known: SONNET, images: false, outputTokens: 32_000 })])
    const listed = listFor(SITE, [aggregator, program])
    expect(listed.map((each) => each.entry)).toEqual([{ id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', contextTokens: 200_000, outputTokens: 32_000, tools: true, images: false }])
    expect(rawIdOf(listed[0], 'model-c1a0de0c0de0')).toBe('sonnet')
  })

  it('reads no model out of an id: one no provider says it knows stays unknown, however it is named', () => {
    for (const id of ['gpt-5', 'claude-sonnet-5-5', 'sonnet']) {
      const [only] = listFor(SITE, [source('model-dddddddddddd', [model(id)])])
      expect(only?.entry.id, id).toMatch(/^m-[0-9a-f]{24}$/)
    }
  })

  it('takes a known that is not whole as none', () => {
    for (const known of [null, 'gpt-5', {}, { id: 'gpt-5' }, { name: 'GPT-5' }, { id: '', name: 'GPT-5' }, { id: 'a'.repeat(129), name: 'GPT-5' }]) {
      const [only] = listFor(SITE, [source('model-dddddddddddd', [model('gpt-5', { known })])])
      expect(only?.entry.id, JSON.stringify(known)).toMatch(/^m-[0-9a-f]{24}$/)
    }
  })

  it('remembers which of its own ids each connection answers a model by, preferring the id that is the catalogue\'s', () => {
    const a = source('model-aaaaaaaaaaaa', [model('gpt-5-2025-08-07', { known: GPT }), model('gpt-5', { known: GPT })])
    const b = source('model-bbbbbbbbbbbb', [model('openai/gpt-5', { known: GPT })])
    const [listed] = listFor(SITE, [a, b])
    expect(rawIdOf(listed, 'model-aaaaaaaaaaaa')).toBe('gpt-5')
    expect(rawIdOf(listed, 'model-bbbbbbbbbbbb')).toBe('openai/gpt-5')
    expect(rawIdOf(listed, 'model-cccccccccccc')).toBeUndefined()
  })

  it('keeps the first connection\'s own id when none is the maker\'s', () => {
    const [listed] = listFor(SITE, [source('model-aaaaaaaaaaaa', [model('openai/gpt-5', { known: GPT }), model('azure/gpt-5', { known: GPT })])])
    expect(rawIdOf(listed, 'model-aaaaaaaaaaaa')).toBe('openai/gpt-5')
  })

  it('leaves out an entry that is not one, and lists at most as many as the code holds', () => {
    const bad = [{ id: 'x' }, null, { ...model('gpt-5'), contextTokens: 'many' }, { ...model('gpt-5'), name: '' }, model('a'.repeat(129))]
    expect(listFor(SITE, [{ id: 'model-aaaaaaaaaaaa', entries: bad }])).toEqual([])
    const many = Array.from({ length: MAX_LISTED + 10 }, (_, at) => model(`local-model-${String(at)}`))
    expect(listFor(SITE, [source('model-aaaaaaaaaaaa', many)])).toHaveLength(MAX_LISTED)
  })
})

describe('a model no provider says it knows', () => {
  const ollama = source('model-eeeeeeeeeeee', [model('llama3.2:latest', { tools: true, images: false })])

  it('is offered under an id that is the same for one site every time and differs for another site', () => {
    const [first] = listFor(SITE, [ollama])
    const [again] = listFor(SITE, [ollama])
    const [other] = listFor({ ...SITE, caller: 'https://other.eth' }, [ollama])
    expect(first?.entry.id).toMatch(/^m-[0-9a-f]{24}$/)
    expect(again?.entry.id).toBe(first?.entry.id)
    expect(other?.entry.id).not.toBe(first?.entry.id)
  })

  it('differs with the key the browser keeps, and with the connection that lists it', () => {
    const [first] = listFor(SITE, [ollama])
    const [rekeyed] = listFor({ ...SITE, key: new Uint8Array(32).fill(8) }, [ollama])
    const [moved] = listFor(SITE, [{ ...ollama, id: 'model-ffffffffffff' }])
    expect(rekeyed?.entry.id).not.toBe(first?.entry.id)
    expect(moved?.entry.id).not.toBe(first?.entry.id)
  })

  it('is listed once for each connection that lists it, since nothing says they are the same model', () => {
    const second = { ...ollama, id: 'model-ffffffffffff' }
    expect(listFor(SITE, [ollama, second])).toHaveLength(2)
  })

  it('says only what it can do, and nothing the connection called it', () => {
    const [listed] = listFor(SITE, [ollama])
    expect(listed?.entry.name).toBe('Chat model with tools')
    expect(JSON.stringify(listed?.entry)).not.toMatch(/llama|latest|model-eeee/)
    expect(unknownName(model('x', { tools: false, images: false }))).toBe('Chat model')
    expect(unknownName(model('x', { tools: false, images: true }))).toBe('Chat model with images')
    expect(unknownName(model('x', { tools: true, images: true }))).toBe('Chat model with tools and images')
  })

  it('shows the connection\'s own name only where the constant that says so is turned on', () => {
    expect(SHOW_OWN_NAME_OF_UNKNOWN_MODELS).toBe(false)
    expect(unknownName(model('llama3.2:latest', { name: 'Llama 3.2' }), true)).toBe('Llama 3.2')
  })

  it('keeps its limits as the connection states them', () => {
    const [listed] = listFor(SITE, [source('model-eeeeeeeeeeee', [model('mystery', { contextTokens: 32_000, outputTokens: 4_096, tools: false, images: false })])])
    expect(listed?.entry).toMatchObject({ contextTokens: 32_000, outputTokens: 4_096, tools: false, images: false })
  })
})
