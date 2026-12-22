// The script the hidden page of the engine spec runs: the model library, bundled for a page, asked through the engine's guarded `fetch`. What the spec reads of
// each call is plain data: the text as it arrived, when the first piece came, how the call ended.
import { createModels, createProvider, InMemoryCredentialStore } from '@earendil-works/pi-ai'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { guardedFetch } from '../../engine/guarded-fetch.js'

interface ProbeRequest {
  readonly api: 'openai-completions' | 'anthropic-messages'
  /** The connection's address, up to its API path. */
  readonly baseUrl: string
  /** Ends the call with the person's signal as soon as the first piece of text has come. */
  readonly abortAfterFirst?: boolean
}

interface ProbeAnswer {
  readonly text: string
  /** Milliseconds from the call to the first piece of text; -1 when none came. */
  readonly firstMs: number
  readonly totalMs: number
  readonly stopReason: string
  readonly error?: string
}

async function probeModels ({ api, baseUrl, abortAfterFirst = false }: ProbeRequest): Promise<ProbeAnswer> {
  const models = createModels({ credentials: new InMemoryCredentialStore(), authContext: { env: async () => undefined, fileExists: async () => false }, identity: { userAgent: { custom: 'Orivon' }, attribution: null } })
  const model = { id: 'probe-model', name: 'Probe', api, provider: 'probe', baseUrl, reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 1024 } as const
  models.setProvider(createProvider({
    id: 'probe',
    name: 'Probe',
    baseUrl,
    auth: { apiKey: { name: 'Probe', resolve: async ({ credential }) => credential?.key === undefined ? undefined : { auth: { apiKey: credential.key } } } },
    models: [model as never],
    api: api === 'openai-completions' ? openAICompletionsApi() : anthropicMessagesApi()
  }))
  const abort = new AbortController()
  const guard = guardedFetch(async (url, init) => await fetch(url, init), baseUrl)
  const started = performance.now()
  let text = ''
  let firstMs = -1
  let stopReason = ''
  let error: string | undefined
  const events = models.stream(model as never, { messages: [{ role: 'user', content: 'hello', timestamp: 0 }] }, { apiKey: 'sk-probe', fetch: guard.fetch as typeof fetch, signal: abort.signal, maxRetries: 0, maxTokens: 64 })
  for await (const event of events) {
    if (event.type === 'text_delta') {
      if (firstMs < 0) firstMs = Math.round(performance.now() - started)
      text += event.delta
      if (abortAfterFirst) abort.abort()
    } else if (event.type === 'done') {
      stopReason = event.message.stopReason
    } else if (event.type === 'error') {
      stopReason = event.error.stopReason
      error = `${event.error.errorMessage ?? ''} ${guard.evidence()?.network ?? ''}`.trim()
    }
  }
  return { text, firstMs, totalMs: Math.round(performance.now() - started), stopReason, ...(error === undefined ? {} : { error }) }
}

Object.assign(window, { probeModels })
