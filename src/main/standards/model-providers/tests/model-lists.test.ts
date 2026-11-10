// A service's list of models read into the entries of `models()`: the request each kind makes and the response shape each service documents
// (invented ids and figures in the documented fields), the limits taken from the service, then the catalogue, then the stated default, and the
// failure kind a refused list is read as.
import { describe, expect, it } from 'vitest'
import { HostedRefused } from '../../../route/hosted-road.js'
import { guardedFetch } from '../guarded-fetch.js'
import type { Fetch } from '../guarded-fetch.js'
import { DEFAULT_LIMITS, LIST_MAX_BYTES, SHOW_MAX_BYTES, listModels } from '../model-lists.js'
import type { Catalogue, CatalogueEntry, ListOutcome } from '../model-lists.js'
import type { ConnectionKind } from '../connection-kinds.js'

const KEY = 'sk-list-key-0123456789'
const entry = (name: string, contextTokens: number, outputTokens: number, images = true): CatalogueEntry => ({ name, contextTokens, outputTokens, tools: true, images })
const NONE: Catalogue = new Map()

interface Sent { readonly url: string, readonly method: string, readonly headers: Record<string, string>, readonly body: string | undefined }

/** A service that answers each address with a fixed response, and remembers what it was asked. */
function service (answers: Record<string, unknown | { status: number, body?: string }>): { fetch: Fetch, sent: Sent[] } {
  const sent: Sent[] = []
  return {
    sent,
    fetch: async (url, init) => {
      sent.push({ url, method: init?.method ?? 'GET', headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([name, value]) => [name.toLowerCase(), value])), body: init?.body as string | undefined })
      const path = Object.keys(answers).find((known) => url === known || url.endsWith(known))
      const answer = path === undefined ? { status: 404, body: '{"error":"not found"}' } : answers[path]
      if (typeof answer === 'object' && answer !== null && 'status' in answer) return await Promise.resolve(new Response((answer as { body?: string }).body ?? '', { status: (answer as { status: number }).status }))
      return await Promise.resolve(new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } }))
    }
  }
}

async function list (kind: ConnectionKind, baseUrl: string, base: Fetch, over: { key?: string | undefined, catalogue?: Catalogue, only?: string[] } = {}): Promise<ListOutcome> {
  return await listModels({ kind, baseUrl, key: 'key' in over ? over.key : KEY, guard: guardedFetch(base, baseUrl), catalogue: over.catalogue ?? NONE, ...(over.only === undefined ? {} : { only: over.only }) })
}

const models = (outcome: ListOutcome) => {
  if (!outcome.ok) throw new Error(`the list failed: ${outcome.failure}`)
  return outcome.models
}

describe('OpenAI', () => {
  const documented = { object: 'list', data: ['gpt-5', 'gpt-4o', 'gpt-4o-2024-08-06', 'gpt-9-new', 'text-embedding-3-small', 'whisper-1', 'dall-e-3', 'gpt-image-1', 'tts-1', 'omni-moderation-latest', 'gpt-4o-realtime-preview', 'gpt-3.5-turbo-instruct'].map((id) => ({ id, object: 'model', created: 1686935002, owned_by: 'openai', shutdown_date: null })) }
  const known: Catalogue = new Map([['gpt-5', entry('GPT-5', 400000, 128000)], ['gpt-4o', entry('GPT-4o', 128000, 16384)]])

  it('is asked with the key as a bearer, and keeps the chat models with their catalogue limits', async () => {
    const { fetch, sent } = service({ '/v1/models': documented })
    const found = models(await list('openai', 'https://api.openai.com/v1', fetch, { catalogue: known }))
    expect(sent).toEqual([{ url: 'https://api.openai.com/v1/models', method: 'GET', headers: { accept: 'application/json', authorization: `Bearer ${KEY}` }, body: undefined }])
    expect(found.map((model) => model.id)).toEqual(['gpt-5', 'gpt-4o', 'gpt-9-new'])
    expect(found[0]).toEqual({ id: 'gpt-5', name: 'GPT-5', contextTokens: 400000, outputTokens: 128000, tools: true, images: true })
  })

  it('gives a model neither the service nor the catalogue states the stated default, and claims nothing for it', async () => {
    const { fetch } = service({ '/v1/models': documented })
    const found = models(await list('openai', 'https://api.openai.com/v1', fetch, { catalogue: known }))
    expect(found.find((model) => model.id === 'gpt-9-new')).toEqual({ id: 'gpt-9-new', name: 'gpt-9-new', contextTokens: DEFAULT_LIMITS.contextTokens, outputTokens: DEFAULT_LIMITS.outputTokens, tools: false, images: false })
    expect(DEFAULT_LIMITS).toEqual({ contextTokens: 8192, outputTokens: 4096, tools: false, images: false })
  })
})

describe('Anthropic', () => {
  const documented = {
    data: [
      { id: 'claude-opus-5-5', type: 'model', display_name: 'Claude Opus 5.5', created_at: '2026-09-21T00:00:00Z', max_input_tokens: 1000000, max_tokens: 128000, capabilities: { image_input: { supported: true }, pdf_input: { supported: true }, structured_outputs: { supported: true } } },
      { id: 'claude-haiku-text', type: 'model', display_name: 'Claude Text', created_at: '2026-01-01T00:00:00Z', max_input_tokens: 200000, max_tokens: 8192, capabilities: { image_input: { supported: false } } },
      { id: 'claude-no-limits', type: 'model', display_name: 'Claude No Limits', created_at: '2026-01-01T00:00:00Z' },
      { id: 'something-else', type: 'model', display_name: 'Not Claude', created_at: '2026-01-01T00:00:00Z' }
    ],
    first_id: 'claude-opus-5-5',
    has_more: false,
    last_id: 'something-else'
  }

  it('is asked with the key header of the service, never as a bearer or in the address', async () => {
    const { fetch, sent } = service({ '/v1/models?limit=1000': documented })
    models(await list('anthropic', 'https://api.anthropic.com', fetch))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ url: 'https://api.anthropic.com/v1/models?limit=1000', method: 'GET', headers: { 'x-api-key': KEY, 'anthropic-version': '2023-06-01' } })
    expect(sent[0]?.headers.authorization).toBeUndefined()
    expect(sent[0]?.url).not.toContain(KEY)
  })

  it('reads the real window, the output limit and the picture support from the service', async () => {
    const { fetch } = service({ '/v1/models?limit=1000': documented })
    const found = models(await list('anthropic', 'https://api.anthropic.com', fetch, { catalogue: new Map([['claude-no-limits', entry('Catalogue name', 300000, 64000, true)]]) }))
    expect(found.map((model) => model.id)).toEqual(['claude-opus-5-5', 'claude-haiku-text', 'claude-no-limits'])
    expect(found[0]).toEqual({ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', contextTokens: 1000000, outputTokens: 128000, tools: true, images: true })
    expect(found[1]).toMatchObject({ contextTokens: 200000, outputTokens: 8192, tools: true, images: false })
    expect(found[2], 'the catalogue answers where the service states no limit').toMatchObject({ name: 'Claude No Limits', contextTokens: 300000, outputTokens: 64000, images: true })
  })
})

describe('Gemini', () => {
  const documented = {
    models: [
      { name: 'models/gemini-2.5-flash', baseModelId: '', version: '001', displayName: 'Gemini 2.5 Flash', description: 'Fast', inputTokenLimit: 1048576, outputTokenLimit: 65536, supportedGenerationMethods: ['generateContent', 'countTokens'], thinking: true },
      { name: 'models/text-embedding-004', version: '004', displayName: 'Text Embedding', inputTokenLimit: 2048, outputTokenLimit: 1, supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-2.5-flash-image', version: '001', displayName: 'Image', inputTokenLimit: 32768, outputTokenLimit: 32768, supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemma-3-27b-it', version: '001', displayName: 'Gemma 3 27B', inputTokenLimit: 131072, outputTokenLimit: 8192, supportedGenerationMethods: ['generateContent'] }
    ],
    nextPageToken: ''
  }

  it('lists through the service\'s own models call, with the key in a header and not in the address', async () => {
    const { fetch, sent } = service({ '/v1beta/models?pageSize=1000': documented })
    const found = models(await list('gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', fetch))
    expect(sent[0]).toMatchObject({ url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', headers: { 'x-goog-api-key': KEY } })
    expect(sent[0]?.url).not.toContain(KEY)
    expect(found).toEqual([
      { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', contextTokens: 1048576, outputTokens: 65536, tools: true, images: true },
      { id: 'gemma-3-27b-it', name: 'Gemma 3 27B', contextTokens: 131072, outputTokens: 8192, tools: false, images: false }
    ])
  })
})

describe('OpenRouter', () => {
  const row = (id: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
    id, name: `Vendor: ${id}`, created: 1, context_length: 200000,
    architecture: { modality: 'text+image->text', input_modalities: ['text', 'image'], output_modalities: ['text'], tokenizer: 'Other' },
    pricing: { prompt: '0.000001', completion: '0.000002' },
    top_provider: { context_length: 190000, max_completion_tokens: 16000, is_moderated: false },
    supported_parameters: ['tools', 'tool_choice', 'max_tokens', 'temperature'],
    ...over
  })

  it('keeps the text models, those that call tools first, with the limits of the provider behind each', async () => {
    const { fetch, sent } = service({ '/api/v1/models': { data: [
      row('plain/chat', { supported_parameters: ['max_tokens'], architecture: { input_modalities: ['text'], output_modalities: ['text'] } }),
      row('vendor/tools'),
      row('vendor/draws', { architecture: { input_modalities: ['text'], output_modalities: ['image'] } }),
      row('vendor/no-top', { top_provider: { context_length: null, max_completion_tokens: null } })
    ] } })
    const found = models(await list('openrouter', 'https://openrouter.ai/api/v1', fetch))
    expect(sent[0]).toMatchObject({ url: 'https://openrouter.ai/api/v1/models', headers: { authorization: `Bearer ${KEY}` } })
    expect(found.map((model) => model.id)).toEqual(['vendor/tools', 'vendor/no-top', 'plain/chat'])
    expect(found[0]).toEqual({ id: 'vendor/tools', name: 'Vendor: vendor/tools', contextTokens: 190000, outputTokens: 16000, tools: true, images: true })
    expect(found[1], 'the service\'s own window when the provider states none').toMatchObject({ contextTokens: 200000, outputTokens: DEFAULT_LIMITS.outputTokens })
    expect(found[2]).toMatchObject({ tools: false, images: false })
  })

  it('keeps at most as many as models() holds, and only the ones the person chose when they chose', async () => {
    const data = Array.from({ length: 300 }, (_, at) => row(`vendor/model-${String(at)}`))
    const { fetch } = service({ '/api/v1/models': { data } })
    expect(models(await list('openrouter', 'https://openrouter.ai/api/v1', fetch))).toHaveLength(64)
    const chosen = models(await list('openrouter', 'https://openrouter.ai/api/v1', fetch, { only: ['vendor/model-250', 'vendor/missing'] }))
    expect(chosen.map((model) => model.id)).toEqual(['vendor/model-250'])
  })
})

describe('Ollama', () => {
  const tags = { models: [
    { name: 'llama3.2:latest', model: 'llama3.2:latest', modified_at: '2025-05-04T17:37:44.706015396-07:00', size: 2019393189, digest: 'a80c', details: { family: 'llama' } },
    { name: 'llava:latest', model: 'llava:latest', details: { family: 'llama' } },
    { name: 'nomic-embed-text:latest', model: 'nomic-embed-text:latest', details: { family: 'nomic-bert' } },
    { name: 'broken:latest', model: 'broken:latest' }
  ] }
  const show = (info: Record<string, unknown>, capabilities?: string[]): unknown => ({ modelfile: '', parameters: '', template: '', details: { family: 'llama' }, model_info: info, ...(capabilities === undefined ? {} : { capabilities }) })

  it('lists what the server holds, then asks about each model\'s window and what it can do, at the server\'s own address and without a key', async () => {
    const answers: Record<string, unknown> = { '/api/tags': tags }
    const { fetch, sent } = service(answers)
    const bodies: Record<string, unknown> = {
      'llama3.2:latest': show({ 'general.architecture': 'llama', 'llama.context_length': 131072 }, ['completion', 'tools']),
      'llava:latest': show({ 'general.architecture': 'llama', 'llama.context_length': 4096 }, ['completion', 'vision']),
      'nomic-embed-text:latest': show({ 'nomic-bert.context_length': 2048 }, ['embedding']),
      'broken:latest': { status: 500, body: 'boom' }
    }
    const asking: Fetch = async (url, init) => {
      if (url.endsWith('/api/show')) {
        const wanted = (JSON.parse(init?.body as string) as { model: string }).model
        sent.push({ url, method: 'POST', headers: {}, body: init?.body as string })
        const answer = bodies[wanted]
        return await Promise.resolve(typeof answer === 'object' && answer !== null && 'status' in answer ? new Response('boom', { status: 500 }) : new Response(JSON.stringify(answer), { status: 200 }))
      }
      return await fetch(url, init)
    }
    const found = models(await list('ollama', 'http://127.0.0.1:11434/v1', asking, { key: undefined }))
    expect(sent[0]).toMatchObject({ url: 'http://127.0.0.1:11434/api/tags', method: 'GET' })
    expect(sent[0]?.headers.authorization).toBeUndefined()
    expect(found).toEqual([
      { id: 'llama3.2:latest', name: 'llama3.2:latest', contextTokens: 131072, outputTokens: DEFAULT_LIMITS.outputTokens, tools: true, images: false },
      { id: 'llava:latest', name: 'llava:latest', contextTokens: 4096, outputTokens: 4096, tools: false, images: true },
      { id: 'broken:latest', name: 'broken:latest', contextTokens: DEFAULT_LIMITS.contextTokens, outputTokens: DEFAULT_LIMITS.outputTokens, tools: false, images: false }
    ])
  })
})

describe('an OpenAI-compatible server', () => {
  it('lists every model it names, with the window it states or the stated default', async () => {
    const { fetch, sent } = service({ '/v1/models': { object: 'list', data: [{ id: 'qwen-local', object: 'model', owned_by: 'me', max_model_len: 32768 }, { id: 'plain-local', object: 'model' }] } })
    const found = models(await list('openai-compatible', 'http://127.0.0.1:1234/v1', fetch, { key: undefined }))
    expect(sent[0]?.headers.authorization).toBeUndefined()
    expect(found).toEqual([
      { id: 'qwen-local', name: 'qwen-local', contextTokens: 32768, outputTokens: 4096, tools: false, images: false },
      { id: 'plain-local', name: 'plain-local', contextTokens: 8192, outputTokens: 4096, tools: false, images: false }
    ])
  })
})

describe('a list that fails', () => {
  const at: Array<[ConnectionKind, string]> = [['openai', 'https://api.openai.com/v1'], ['anthropic', 'https://api.anthropic.com'], ['gemini', 'https://generativelanguage.googleapis.com/v1beta/openai'], ['xai', 'https://api.x.ai/v1'], ['openrouter', 'https://openrouter.ai/api/v1'], ['openai-compatible', 'https://models.example.test/v1']]

  it.each(at)('is told as the failure kind of the answer when the key of %s is refused', async (kind, baseUrl) => {
    const refusing: Fetch = async () => await Promise.resolve(new Response('{"error":{"message":"Incorrect API key provided","code":"invalid_api_key"}}', { status: 401 }))
    expect(await list(kind, baseUrl, refusing)).toEqual({ ok: false, failure: 'auth' })
  })

  it('says a spent balance is a spent balance', async () => {
    const refusing: Fetch = async () => await Promise.resolve(new Response('{"error":{"message":"Insufficient credits","code":402}}', { status: 402 }))
    expect(await list('openrouter', 'https://openrouter.ai/api/v1', refusing)).toEqual({ ok: false, failure: 'usage-limit' })
  })

  it('says an address with no list is an address that cannot be reached, not a model that is missing', async () => {
    const { fetch } = service({})
    expect(await list('openai-compatible', 'https://models.example.test/v1', fetch)).toEqual({ ok: false, failure: 'connection' })
  })

  it('says a server that is not there is not there', async () => {
    const down: Fetch = async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:11434') }
    expect(await list('ollama', 'http://127.0.0.1:11434/v1', down, { key: undefined })).toEqual({ ok: false, failure: 'connection' })
  })

  it('says a road that refused the request for where its server is is that, and not a server that is not there', async () => {
    for (const reason of ['inside', 'connected-inside', 'unobserved', 'proxy'] as const) {
      const refused: Fetch = async () => { throw new HostedRefused(reason) }
      expect(await list('openai', 'https://api.openai.com/v1', refused), reason).toEqual({ ok: false, failure: 'local-address' })
    }
  })

  it('says a name that could not be looked up is a server that could not be reached', async () => {
    const unresolved: Fetch = async () => { throw new HostedRefused('unresolved') }
    expect(await list('openai', 'https://api.openai.com/v1', unresolved)).toEqual({ ok: false, failure: 'connection' })
  })

  it('refuses an answer that is not a list, and a list with nothing that answers a conversation', async () => {
    const html: Fetch = async () => await Promise.resolve(new Response('<html>welcome</html>', { status: 200 }))
    expect(await list('openai-compatible', 'https://models.example.test/v1', html)).toEqual({ ok: false, failure: 'rejected' })
    const shape = service({ '/v1/models': { hello: 'world' } })
    expect(await list('openai-compatible', 'https://models.example.test/v1', shape.fetch)).toEqual({ ok: false, failure: 'rejected' })
    const empty = service({ '/v1/models': { data: [{ id: 'text-embedding-3-small' }, { id: 'whisper-1' }] } })
    expect(await list('openai', 'https://api.openai.com/v1', empty.fetch)).toEqual({ ok: false, failure: 'model-unavailable' })
  })

  it('makes no request to another address than the connection\'s', async () => {
    const wrong: Fetch = async () => await Promise.resolve(new Response('{}'))
    const guard = guardedFetch(wrong, 'https://api.openai.com/v1')
    await expect(guard.fetch('https://evil.example.test/v1/models')).rejects.toThrow('only made to the address of its connection')
  })
})

/** A body that is a valid answer followed by white space for ever: `pulled` is what was read from it, `cancelled` whether the reader gave up. */
function endless (answer: unknown, headers: Record<string, string> = {}): { response: () => Response, pulled: () => number, cancelled: () => boolean } {
  const CHUNK = 64 * 1024
  let pulled = 0
  let cancelled = false
  const head = new TextEncoder().encode(JSON.stringify(answer))
  const padding = new Uint8Array(CHUNK).fill(0x20)
  return {
    pulled: () => pulled,
    cancelled: () => cancelled,
    response: () => new Response(new ReadableStream<Uint8Array>({
      pull: (controller) => {
        const first = pulled === 0
        controller.enqueue(first ? head : padding)
        pulled += first ? head.byteLength : CHUNK
        // A stop of last resort, far past any cap, so a reader that never gives up ends the test.
        if (pulled > 8 * LIST_MAX_BYTES) controller.close()
      },
      cancel: () => { cancelled = true }
    }), { status: 200, headers })
  }
}

describe('an answer longer than a list can be', () => {
  const documented = { object: 'list', data: [{ id: 'gpt-5' }] }
  const CHUNK = 64 * 1024

  it('is cancelled where it passes the cap, and is a refusal', async () => {
    const body = endless(documented)
    const outcome = await list('openai', 'https://api.openai.com/v1', async () => await Promise.resolve(body.response()))
    expect(outcome).toEqual({ ok: false, failure: 'rejected' })
    expect(body.cancelled(), 'the body is cancelled').toBe(true)
    expect(body.pulled(), 'and not read past the cap by more than a few chunks').toBeLessThanOrEqual(LIST_MAX_BYTES + 3 * CHUNK)
  })

  it('is refused without being read when the service declares its length', async () => {
    const body = endless(documented, { 'content-length': String(LIST_MAX_BYTES + 1) })
    const outcome = await list('anthropic', 'https://api.anthropic.com', async () => await Promise.resolve(body.response()))
    expect(outcome).toEqual({ ok: false, failure: 'rejected' })
    expect(body.cancelled()).toBe(true)
    expect(body.pulled()).toBeLessThanOrEqual(3 * CHUNK)
  })

  it('is read in full when it is exactly the cap', async () => {
    const json = JSON.stringify({ object: 'list', data: [{ id: 'gpt-5' }] })
    const exact = json + ' '.repeat(LIST_MAX_BYTES - json.length)
    const outcome = await list('openai', 'https://api.openai.com/v1', async () => await Promise.resolve(new Response(exact, { status: 200 })))
    expect(models(outcome).map((model) => model.id)).toEqual(['gpt-5'])
  })

  it('ends the list of a local server whose answer about one model is longer than that answer can be', async () => {
    expect(SHOW_MAX_BYTES, 'a model\'s own answer is held to less than a list').toBeLessThan(LIST_MAX_BYTES)
    const body = endless({ capabilities: ['completion'], model_info: { 'llama.context_length': 4096 } })
    const asking: Fetch = async (url) => url.endsWith('/api/tags')
      ? await Promise.resolve(new Response(JSON.stringify({ models: [{ name: 'a:latest' }, { name: 'b:latest' }, { name: 'c:latest' }] }), { status: 200 }))
      : await Promise.resolve(body.response())
    const outcome = await list('ollama', 'http://127.0.0.1:11434/v1', asking, { key: undefined })
    expect(outcome).toEqual({ ok: false, failure: 'rejected' })
    expect(body.cancelled()).toBe(true)
    expect(body.pulled(), 'no request read more than the cap').toBeLessThanOrEqual(4 * (SHOW_MAX_BYTES + 3 * CHUNK))
  })
})
