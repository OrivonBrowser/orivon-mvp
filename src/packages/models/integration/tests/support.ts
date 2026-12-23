// What the tests of the connections share: a storage and a secret store in memory, an engine whose answers a test writes by hand, and the context the browser hands a function.
import type { IntegrationCallContext, OrivonIntegrationHost, OrivonSecrets } from '../../../../contracts/index.js'
import { FAILURE_WORDS } from '../../../../standards/llm/failure-words.js'
import type { FailureKind } from '../../../../standards/llm/failure-words.js'
import { capabilityProblem, requestProblem } from '../../../../standards/llm/request-rules.js'
import { KINDS, keyProblem } from '../../engine/connection-kinds.js'
import type { EngineCall, EngineFinal, EngineItem, EngineModel, EngineRequest, ListOutcome, ModelEngine } from '../../engine-port.js'
import { createConnectionStore } from '../connection-store.js'
import type { NewConnection } from '../connection.js'
import { createKeyStore } from '../key-store.js'
import { createModelHealth } from '../model-health.js'
import { createMoveRecord } from '../move-notes.js'
import { createProvider } from '../provider.js'
import { createRemovals } from '../removals.js'
import { createModelService } from '../service.js'
import type { PlanPort } from '../plan-port.js'
import type { KeptText } from '../storage.js'
import { createUsageRecord } from '../usage-record.js'

export const NOW = 1_800_000_000_000

export const memoryText = (held = new Map<string, string>()): KeptText & { readonly held: Map<string, string> } => ({
  held,
  get: (name) => held.get(name) ?? null,
  set: (name, value) => { held.set(name, value) },
  remove: (name) => { held.delete(name) }
})

/** Secrets whose ciphertext is the text reversed: unreadable as it stands, and only this object opens it. */
export const fakeSecrets = (available = true): OrivonSecrets => ({
  available: async () => available,
  encrypt: async (bytes) => Uint8Array.from(bytes).reverse(),
  decrypt: async (bytes) => Uint8Array.from(bytes).reverse()
})

export const model = (id: string, over: Partial<EngineModel> = {}): EngineModel => ({ id, name: id.toUpperCase(), contextTokens: 8192, outputTokens: 1024, tools: true, images: false, ...over })

export const ASK: EngineRequest = { input: [{ role: 'user', parts: [{ type: 'text', text: 'What is the weather like?' }] }] }
export const USAGE = { inputTokens: 10, outputTokens: 4 }

export const failing = (kind: FailureKind): Error => Object.assign(new Error(FAILURE_WORDS[kind]), { kind, usage: { inputTokens: 0, outputTokens: 0 }, sent: true })

export type Answer = 'ok' | FailureKind | 'fails-after-item'

export interface FakeEngine extends ModelEngine {
  readonly calls: EngineCall[]
  /** How each connection answers, by its id; `ok` when not named. */
  readonly answers: Map<string, Answer>
  /** What the next list of a service's models gives. */
  listing: ListOutcome
  readonly listed: Array<{ readonly key: string | undefined, readonly baseUrl: string }>
}

export function fakeEngine (): FakeEngine {
  const calls: EngineCall[] = []
  const answers = new Map<string, Answer>()
  const engine: FakeEngine = {
    calls,
    answers,
    listing: { ok: true, models: [model('small'), model('large', { images: true })] },
    listed: [],
    kinds: KINDS,
    failureWords: FAILURE_WORDS,
    keyProblem,
    requestProblem,
    capabilityProblem,
    list: async ({ key, baseUrl }) => { engine.listed.push({ key, baseUrl }); return engine.listing },
    effortLevels: async () => new Map([['large', ['low', 'high'] as const]]),
    knownOf: async (_kind, id) => id === 'large' ? { id: 'maker/large', name: 'Large' } : undefined,
    async * answer (call): AsyncGenerator<EngineItem, EngineFinal> {
      calls.push(call)
      const how = answers.get(call.connection.id) ?? 'ok'
      if (how !== 'ok' && how !== 'fails-after-item') throw failing(how)
      yield { type: 'text', text: 'Hello' }
      if (how === 'fails-after-item') throw failing('connection')
      return { stopReason: 'end', usage: USAGE }
    },
    thinkingHeld: () => ({ conversations: 0, turns: 0, bytes: 0 }),
    forget: () => {}
  }
  return engine
}

export const PLAN_MODEL = model('small')

/** A sign-in port whose tokens are held here: `signedOut` names the connections that lost theirs. */
export function fakePlan (over: Partial<PlanPort> = {}): PlanPort & { readonly signedOut: Set<string>, readonly revoked: string[] } {
  const signedOut = new Set<string>()
  const revoked: string[] = []
  return {
    signedOut,
    revoked,
    name: 'ChatGPT plan',
    address: 'https://api.openai.com/v1',
    models: [PLAN_MODEL],
    words: { button: 'Continue' },
    signIn: async (_client, show) => { show('https://auth.example/authorize'); return { ok: true, tokens: { clientId: 'c', subject: 'me', refresh: 'r' } } },
    keep: async () => true,
    accessFor: async () => 'access',
    renewing: (_id, fetch) => fetch,
    limited: (answer) => answer,
    clientIdOf: async () => 'c',
    subjectOf: async () => 'me',
    signInState: (id) => signedOut.has(id) ? 'signed-out' : 'signed-in',
    warm: async () => {},
    revoke: async (id) => { revoked.push(id); return true },
    revokeTokens: async () => true,
    forget: async () => {},
    ...over
  }
}

export class Refused extends Error {
  constructor (readonly code: 'invalid' | 'limit', message: string) { super(message) }
}

export const errors: Pick<OrivonIntegrationHost, 'refusal' | 'limit'> = {
  refusal: (reason) => new Refused('invalid', reason),
  limit: (reason) => new Refused('limit', reason)
}

export const context = (over: Partial<IntegrationCallContext> = {}): IntegrationCallContext => ({
  depth: 1,
  deadlineAt: NOW + 60_000,
  signal: new AbortController().signal,
  use: () => { throw new Error('this call may use no code') },
  progress: () => {},
  prove: () => {},
  siteId: 'site-a',
  ...over
})

export function rig (over: { plan?: PlanPort, secrets?: OrivonSecrets, kept?: KeptText & { readonly held: Map<string, string> } } = {}) {
  const engine = fakeEngine()
  const kept = over.kept ?? memoryText()
  const secrets = over.secrets ?? fakeSecrets()
  let clock = NOW
  const now = (): number => clock
  const store = createConnectionStore({ kinds: engine.kinds, kept, now })
  const keys = createKeyStore({ secrets, kept })
  const health = createModelHealth(now, engine.failureWords)
  const usage = createUsageRecord({ kept, now })
  const removals = createRemovals({ kept, keys, listed: (id) => store.get(id) !== undefined, ...(over.plan === undefined ? {} : { plan: over.plan }) })
  const shared = { engine, store, keys, removals, health, usage, moved: createMoveRecord({ kept, store }), fetchFor: () => async () => new Response('{}'), ...(over.plan === undefined ? {} : { plan: over.plan }) }
  const service = createModelService({ ...shared, now, changed: () => {} })
  const provider = createProvider({ ...shared, errors, now })

  /** Adds a connection straight to the store, with a key when it needs one. */
  async function add (description: Partial<NewConnection> = {}): Promise<string> {
    const made = store.add({ kind: 'openai-compatible', name: 'A service', baseUrl: 'https://api.example.test/v1', billing: 'per-request', models: [model('small'), model('large', { images: true })], ...description })
    if (!made.ok) throw new Error(made.reason)
    if (made.connection.billing !== 'none' && made.connection.kind !== 'chatgpt-plan') await keys.put(made.connection.id, `sk-key-of-${made.connection.id}`)
    return made.connection.id
  }
  const local = async (): Promise<string> => await add({ name: 'Home', baseUrl: 'http://127.0.0.1:11434/v1', billing: 'none' })
  const plan = async (): Promise<string> => await add({ kind: 'chatgpt-plan', name: 'Plan', baseUrl: 'https://api.openai.com/v1', billing: 'subscription', models: [PLAN_MODEL] })

  return { engine, kept, store, keys, removals, health, usage, service, provider, shared, add, local, plan, advance: (ms: number) => { clock += ms } }
}

export interface Read { readonly items: EngineItem[], readonly final?: EngineFinal, readonly error?: Error & { readonly code?: string } }

export async function read (stream: unknown): Promise<Read> {
  const iterator = (stream as AsyncIterable<EngineItem, EngineFinal>)[Symbol.asyncIterator]()
  const items: EngineItem[] = []
  try {
    for (;;) {
      const step = await iterator.next()
      if (step.done === true) return { items, final: step.value as EngineFinal }
      items.push(step.value)
    }
  } catch (error) {
    return { items, error: error as Error & { code?: string } }
  }
}
