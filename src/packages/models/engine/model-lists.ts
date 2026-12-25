// What a service says of its models, read into the entries of `LLM_0_1`'s `models()`: one list request per connection, made through the guarded
// `fetch` (so it leaves the way every other request does), and the response of each service read into an id, a name, the real context window and
// output limit, and whether the model calls tools and reads images. Where a service states no limit the library's catalogue is asked, and where
// that has none either the model gets `DEFAULT_LIMITS`: the stated, conservative figures. Plain TypeScript; the catalogue is handed in.
import { joined } from '../../../standards/llm/bytes.js'
import type { ConnectionKind } from './connection-kinds.js'
import { KINDS, keyProblem } from './connection-kinds.js'
import type { FailureKind } from '../../../standards/llm/failure-words.js'
import { classifyFailure } from './failure-kinds.js'
import type { GuardedFetch } from './guarded-fetch.js'
import type { ModelEntry } from '../../../standards/llm/model-types.js'

/** The most models one connection lists. */
export const MAX_MODELS = 64

/** What a model gets when neither its service nor the catalogue states a limit: a small window and answer, and no claim to call tools or read images. */
export const DEFAULT_LIMITS = { contextTokens: 8192, outputTokens: 4096, tools: false, images: false } as const

/** What the library knows of a model of a service. */
export interface CatalogueEntry {
  readonly name: string
  readonly contextTokens: number
  readonly outputTokens: number
  readonly tools: boolean
  readonly images: boolean
}
export type Catalogue = ReadonlyMap<string, CatalogueEntry>

export type ListOutcome = { readonly ok: true, readonly models: readonly ModelEntry[] } | { readonly ok: false, readonly failure: FailureKind }

export interface ListRequest {
  readonly kind: ConnectionKind
  /** The connection's address, as kept. */
  readonly baseUrl: string
  readonly key: string | undefined
  readonly guard: GuardedFetch
  readonly catalogue: Catalogue
  /** Only these ids, when the person chose some. */
  readonly only?: readonly string[]
  readonly signal?: AbortSignal
}

/** The longest a list may take. */
export const LIST_TIMEOUT_MS = 15_000
/** The most a service's list of models may be: the longest hosted list is well under a megabyte, and a server the person typed is no more trusted to stop. */
export const LIST_MAX_BYTES = 4 * 1024 * 1024
/** The most a local server's answer about one model may be: its window, abilities and template are a few kilobytes. */
export const SHOW_MAX_BYTES = 1024 * 1024
/** How many models of a local server are asked about at once. */
const SHOW_PARALLEL = 4
const ANTHROPIC_VERSION = '2023-06-01'
const ENTRY_NAME_MAX = 128

const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const text = (value: unknown): string | undefined => typeof value === 'string' && value !== '' ? value : undefined
const count = (value: unknown, max: number): number | undefined => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max ? value : undefined
const tokens = (value: unknown): number | undefined => count(value, 100_000_000)

/** A model as the catalogue and the service together state it. `undefined` when the id cannot be an id of `models()`. */
function entryOf (id: string | undefined, name: string | undefined, stated: Partial<Omit<CatalogueEntry, 'name'>>, known: CatalogueEntry | undefined): ModelEntry | undefined {
  if (id === undefined || id.length > ENTRY_NAME_MAX) return undefined
  const contextTokens = stated.contextTokens ?? known?.contextTokens ?? DEFAULT_LIMITS.contextTokens
  const outputTokens = Math.min(stated.outputTokens ?? known?.outputTokens ?? DEFAULT_LIMITS.outputTokens, contextTokens)
  return {
    id,
    name: (name ?? known?.name ?? id).slice(0, ENTRY_NAME_MAX),
    contextTokens,
    outputTokens,
    tools: stated.tools ?? known?.tools ?? DEFAULT_LIMITS.tools,
    images: stated.images ?? known?.images ?? DEFAULT_LIMITS.images
  }
}

/** `gpt-4o-2024-08-06` and `gpt-4o-0125` are dated copies of `gpt-4o`. */
const undated = (id: string): string => id.replace(/-\d{4}-\d{2}-\d{2}$/, '').replace(/-\d{4}$/, '')

const NOT_CHAT = /embedding|tts|whisper|dall-e|image|imagine|video|audio|realtime|transcribe|moderation|search|instruct|davinci|babbage|codex/

/** The models of a list that stand for one that answers a conversation: the catalogue's, and new ones of the service's own families. */
function chatModels (ids: readonly string[], known: Catalogue, family: RegExp): string[] {
  const listed = new Set(ids)
  return ids.filter((id) => {
    if (known.has(id)) return true
    if (!family.test(id) || NOT_CHAT.test(id)) return false
    return undated(id) === id || !listed.has(undated(id))
  })
}

function openaiList (body: unknown, request: ListRequest): ModelEntry[] | undefined {
  const data = record(body)?.data
  if (!Array.isArray(data)) return undefined
  const rows = data.map(record).filter((row): row is Record<string, unknown> => row !== undefined && text(row.id) !== undefined)
  const ids = rows.map((row) => row.id as string)
  const wanted = request.kind === 'openai' ? chatModels(ids, request.catalogue, /^(gpt-|o\d|chatgpt-)/)
    : request.kind === 'xai' ? chatModels(ids, request.catalogue, /^grok-/)
      : ids
  const keep = new Set(wanted)
  return rows.filter((row) => keep.has(row.id as string)).flatMap((row) => {
    const id = row.id as string
    // A server that states its own window says it as `max_model_len` (vLLM) or `context_length`.
    const stated = tokens(row.max_model_len) ?? tokens(row.context_length)
    // A server of the person's states nothing of what a model can call: unknown is not no, so tools are sent and the server answers for itself.
    const known = request.catalogue.get(id)
    const unstated = request.kind === 'openai-compatible' && known === undefined
    const entry = entryOf(id, undefined, { ...(stated === undefined ? {} : { contextTokens: stated }), ...(unstated ? { tools: true } : {}) }, known)
    return entry === undefined ? [] : [entry]
  })
}

function anthropicList (body: unknown, request: ListRequest): ModelEntry[] | undefined {
  const data = record(body)?.data
  if (!Array.isArray(data)) return undefined
  return data.map(record).flatMap((row) => {
    const id = text(row?.id)
    if (row === undefined || id === undefined || !id.startsWith('claude-')) return []
    const image = record(record(row.capabilities)?.image_input)?.supported
    const entry = entryOf(id, text(row.display_name), {
      ...(tokens(row.max_input_tokens) === undefined ? {} : { contextTokens: tokens(row.max_input_tokens) as number }),
      ...(tokens(row.max_tokens) === undefined ? {} : { outputTokens: tokens(row.max_tokens) as number }),
      tools: true,
      ...(typeof image === 'boolean' ? { images: image } : {})
    }, request.catalogue.get(id))
    return entry === undefined ? [] : [entry]
  })
}

/** Gemini models that are not for a conversation, or that this connection cannot call as one. */
const GEMINI_NOT_CHAT = /embedding|tts|image|imagen|veo|aqa|live|audio|robotics|computer-use|native-audio/

function geminiList (body: unknown, request: ListRequest): ModelEntry[] | undefined {
  const models = record(body)?.models
  if (!Array.isArray(models)) return undefined
  return models.map(record).flatMap((row) => {
    const id = text(row?.name)?.replace(/^models\//, '')
    const methods = Array.isArray(row?.supportedGenerationMethods) ? row.supportedGenerationMethods : []
    if (row === undefined || id === undefined || !methods.includes('generateContent') || GEMINI_NOT_CHAT.test(id)) return []
    const gemini = id.startsWith('gemini-')
    const entry = entryOf(id, text(row.displayName), {
      ...(tokens(row.inputTokenLimit) === undefined ? {} : { contextTokens: tokens(row.inputTokenLimit) as number }),
      ...(tokens(row.outputTokenLimit) === undefined ? {} : { outputTokens: tokens(row.outputTokenLimit) as number }),
      tools: gemini,
      images: gemini
    }, request.catalogue.get(id))
    return entry === undefined ? [] : [entry]
  })
}

function openrouterList (body: unknown, request: ListRequest): ModelEntry[] | undefined {
  const data = record(body)?.data
  if (!Array.isArray(data)) return undefined
  const entries = data.map(record).flatMap((row) => {
    const id = text(row?.id)
    const architecture = record(row?.architecture)
    const inputs = Array.isArray(architecture?.input_modalities) ? architecture.input_modalities : []
    const outputs = Array.isArray(architecture?.output_modalities) ? architecture.output_modalities : []
    if (row === undefined || id === undefined || !inputs.includes('text') || outputs.length !== 1 || outputs[0] !== 'text') return []
    const top = record(row.top_provider)
    const parameters = Array.isArray(row.supported_parameters) ? row.supported_parameters : []
    const entry = entryOf(id, text(row.name), {
      ...(tokens(top?.context_length ?? row.context_length) === undefined ? {} : { contextTokens: tokens(top?.context_length ?? row.context_length) as number }),
      ...(tokens(top?.max_completion_tokens) === undefined ? {} : { outputTokens: tokens(top?.max_completion_tokens) as number }),
      tools: parameters.includes('tools'),
      images: inputs.includes('image')
    }, undefined)
    return entry === undefined ? [] : [entry]
  })
  // A service with hundreds of models: the ones that call tools come first, in the order the service lists them.
  return [...entries.filter((entry) => entry.tools), ...entries.filter((entry) => !entry.tools)]
}

/** The origin of a server whose chat format is served under `/v1`: its own API lives beside it. */
const originOf = (baseUrl: string): string => new URL(baseUrl).origin

interface Answer { readonly ok: true, readonly json: unknown }
type Fetched = Answer | { readonly ok: false, readonly failure: FailureKind }

/** The body as JSON, read up to `max` bytes; one that is longer, or declares it is, is cancelled where it stands and is `undefined`. An empty or broken one throws. */
async function boundedJson (response: Response, max: number): Promise<unknown> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max) {
    await response.body?.cancel().catch(() => undefined)
    return undefined
  }
  const chunks: Uint8Array[] = []
  const reader = response.body?.getReader()
  let size = 0
  while (reader !== undefined) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => undefined)
      return undefined
    }
    chunks.push(value)
  }
  return JSON.parse(new TextDecoder().decode(joined(chunks))) as unknown
}

/**
 * One request through the guarded `fetch`; a refusal or a failure on the wire is a failure kind, a body that is not JSON or is longer than `maxBytes` is a refusal.
 * `onOver` is told of the second, which is a server not to ask again, as against one that failed or sent what is not JSON.
 */
async function ask (request: ListRequest, url: string, init: RequestInit, maxBytes = LIST_MAX_BYTES, onOver: () => void = () => {}): Promise<Fetched> {
  const signal = AbortSignal.any([AbortSignal.timeout(LIST_TIMEOUT_MS), ...(request.signal === undefined ? [] : [request.signal])])
  try {
    const response = await request.guard.fetch(url, { ...init, signal })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      const wire = request.guard.evidence()
      const failure = classifyFailure({ ...(wire ?? {}), ...(wire?.network === undefined ? {} : { message: wire.network }) })
      // A list that is not there says the address is wrong, not that a model is.
      return { ok: false, failure: failure === 'model-unavailable' ? 'connection' : failure }
    }
    const json = await boundedJson(response, maxBytes)
    if (json === undefined) {
      onOver()
      return { ok: false, failure: 'rejected' }
    }
    return { ok: true, json }
  } catch (error) {
    if (signal.aborted && !(request.signal?.aborted ?? false)) return { ok: false, failure: 'timeout' }
    if (error instanceof SyntaxError) return { ok: false, failure: 'rejected' }
    const wire = request.guard.evidence()
    return { ok: false, failure: classifyFailure({ message: `${error instanceof Error ? error.message : ''} ${wire?.network ?? ''}`, ...(wire?.local === true ? { local: true } : {}) }) }
  }
}

function headersFor (request: ListRequest): Record<string, string> {
  const { key } = request
  const none = { accept: 'application/json' }
  if (key === undefined || key === '') return none
  switch (KINDS[request.kind].list) {
    case 'anthropic': return { ...none, 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION }
    case 'gemini': return { ...none, 'x-goog-api-key': key }
    default: return { ...none, authorization: `Bearer ${key}` }
  }
}

/** The models a local Ollama server serves for a conversation, each asked about its window and what it can do. */
async function ollamaList (request: ListRequest): Promise<ListOutcome> {
  const origin = originOf(request.baseUrl)
  const headers = headersFor(request)
  const tags = await ask(request, `${origin}/api/tags`, { method: 'GET', headers })
  if (!tags.ok) return tags
  const names = Array.isArray(record(tags.json)?.models) ? (record(tags.json)?.models as unknown[]).map((row) => text(record(row)?.name)).filter((name): name is string => name !== undefined) : undefined
  if (names === undefined) return { ok: false, failure: 'rejected' }
  const entries: Array<ModelEntry | undefined> = new Array<ModelEntry | undefined>(Math.min(names.length, MAX_MODELS)).fill(undefined)
  let next = 0
  let tooLong = false
  const work = async (): Promise<void> => {
    while (next < entries.length) {
      const at = next
      next += 1
      const name = names[at] as string
      const shown = await ask(request, `${origin}/api/show`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ model: name }) }, SHOW_MAX_BYTES, () => {
        tooLong = true
        next = entries.length
      })
      const details = shown.ok ? record(shown.json) : undefined
      const capabilities = Array.isArray(details?.capabilities) ? details.capabilities : undefined
      if (capabilities !== undefined && !capabilities.includes('completion')) continue
      const info = record(details?.model_info)
      const windowKey = info === undefined ? undefined : Object.keys(info).find((field) => field.endsWith('.context_length'))
      const contextTokens = windowKey === undefined ? undefined : tokens(info?.[windowKey])
      entries[at] = entryOf(name, undefined, {
        ...(contextTokens === undefined ? {} : { contextTokens }),
        ...(capabilities === undefined ? {} : { tools: capabilities.includes('tools'), images: capabilities.includes('vision') })
      }, undefined)
    }
  }
  await Promise.all(Array.from({ length: SHOW_PARALLEL }, work))
  if (tooLong) return { ok: false, failure: 'rejected' }
  return { ok: true, models: entries.filter((entry): entry is ModelEntry => entry !== undefined) }
}

/** The address of a kind's list, and the way to read what comes back. */
function listUrl (request: ListRequest): string {
  switch (KINDS[request.kind].list) {
    case 'anthropic': return `${request.baseUrl}/v1/models?limit=1000`
    case 'gemini': return `${originOf(request.baseUrl)}/v1beta/models?pageSize=1000`
    default: return `${request.baseUrl}/models`
  }
}

const PARSERS = { openai: openaiList, anthropic: anthropicList, gemini: geminiList, openrouter: openrouterList } as const

/**
 * Asks the service for its models. This is also the check of a connection: a wrong key or address ends here, as the failure kind the service's answer
 * is read as. A list with no model that answers a conversation is `model-unavailable`.
 */
export async function listModels (request: ListRequest): Promise<ListOutcome> {
  if (request.key !== undefined && keyProblem(request.kind, request.key) !== undefined) return { ok: false, failure: 'auth' }
  const shape = KINDS[request.kind].list
  if (shape === undefined) return { ok: false, failure: 'rejected' }
  let models: readonly ModelEntry[]
  if (shape === 'ollama') {
    const listed = await ollamaList(request)
    if (!listed.ok) return listed
    models = listed.models
  } else {
    const answer = await ask(request, listUrl(request), { method: 'GET', headers: headersFor(request) })
    if (!answer.ok) return answer
    const parsed = PARSERS[shape](answer.json, request)
    if (parsed === undefined) return { ok: false, failure: 'rejected' }
    models = parsed
  }
  const chosen = request.only === undefined ? models : models.filter((model) => request.only?.includes(model.id) === true)
  const unique = chosen.filter((model, at) => chosen.findIndex((other) => other.id === model.id) === at).slice(0, MAX_MODELS)
  return unique.length === 0 ? { ok: false, failure: 'model-unavailable' } : { ok: true, models: unique }
}
