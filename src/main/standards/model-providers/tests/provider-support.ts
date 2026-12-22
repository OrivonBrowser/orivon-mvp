// What the tests of the model provider share: a connection, a vault and a ledger in memory, a library whose events a test writes by hand, and
// the context the router hands a provider.
import { createFakeKeyring } from '../../../passwords/dev-password-storage.js'
import type { ProviderContext } from '../../standard-router.js'
import { createCallLedger } from '../call-ledger.js'
import type { CallLedger } from '../call-ledger.js'
import type { ModelConnection } from '../connection.js'
import { createCredentialVault } from '../../../keyring/credential-vault.js'
import type { CredentialVault } from '../../../keyring/credential-vault.js'
import type { Fetch } from '../guarded-fetch.js'
import { createModelHealth } from '../model-health.js'
import type { ModelHealth } from '../model-health.js'
import { createModelProvider } from '../model-provider.js'
import type { ModelProviderDeps } from '../model-provider.js'
import type { StoredChoice } from '../model-choice.js'
import type { EffortLevel, ModelFinal, ModelItem, ModelRequest } from '../model-types.js'
import type { PiCall, PiRunner } from '../pi-bridge.js'
import type { PiEvent, PiMessage } from '../stream-mapping.js'
import type { ThinkingStore } from '../thinking-store.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const NOW = 1_800_000_000_000

export const CONNECTION: ModelConnection = {
  id: 'model-0123456789ab',
  kind: 'openai-compatible',
  name: 'Test service',
  baseUrl: 'https://api.example.test/v1',
  billing: 'per-request',
  refreshedAt: NOW,
  models: [
    { id: 'small', name: 'Small', contextTokens: 8192, outputTokens: 1024, tools: true, images: false },
    { id: 'large', name: 'Large', contextTokens: 200000, outputTokens: 8192, tools: true, images: true }
  ],
  addedAt: NOW
}

export const LOCAL: ModelConnection = { ...CONNECTION, id: 'model-ba9876543210', name: 'Home server', baseUrl: 'http://127.0.0.1:11434/v1', billing: 'none' }

export const ASK: ModelRequest = { input: [{ role: 'user', parts: [{ type: 'text', text: 'What is the weather like?' }] }] }

export const usage = { input: 10, output: 4, cacheRead: 0, cacheWrite: 0 }
export const message = (stopReason: string, errorMessage?: string): PiMessage => ({ stopReason, usage, ...(errorMessage === undefined ? {} : { errorMessage }) })

export const SUCCESS: readonly PiEvent[] = [
  { type: 'start' },
  { type: 'text_delta', delta: 'Hello' },
  { type: 'text_delta', delta: ', world' },
  { type: 'done', reason: 'stop', message: message('stop') }
]

/** A library that sends `events`, calling `fetch` first when a test says so (so the wire shows what a failed request would). */
export interface FakeRunner extends PiRunner {
  readonly calls: PiCall[]
  /** Set by the test: what the library does for the next call. */
  script: (call: PiCall) => AsyncIterable<PiEvent>
  /** Set by the test: the efforts the library's catalogue says each model takes. */
  readonly levels: Map<string, readonly EffortLevel[]>
}

export function fakeRunner (events: readonly PiEvent[] = SUCCESS): FakeRunner {
  const calls: PiCall[] = []
  const levels = new Map<string, readonly EffortLevel[]>()
  const runner: FakeRunner = {
    calls,
    levels,
    script: () => (async function * () { yield * events })(),
    stream: (call) => { calls.push(call); return runner.script(call) },
    forget: () => {},
    providers: () => [],
    catalogue: async () => await Promise.resolve(new Map()),
    effortLevels: async () => await Promise.resolve(levels)
  }
  return runner
}

/** A library whose request fails on the wire with `status` and `body`, and ends with the error the library would report. */
export function failingOnTheWire (status: number, body: string, said = `${String(status)} status code`): FakeRunner {
  const runner = fakeRunner()
  runner.script = (call) => (async function * () {
    await call.fetch(`${call.connection.baseUrl}/chat/completions`, { method: 'POST', body: '{}' })
    yield { type: 'error', reason: 'error', error: message('error', said) }
  })()
  return runner
}

export const context = (over: Partial<ProviderContext> = {}): ProviderContext => ({ depth: 1, deadlineAt: NOW + 60_000, signal: new AbortController().signal, ...over })

export function answering (status: number, body: string): Fetch {
  return async () => await Promise.resolve(new Response(body, { status, headers: { 'content-type': 'application/json' } }))
}

export interface Built {
  readonly provider: ReturnType<typeof createModelProvider>
  readonly ledger: CallLedger
  readonly health: ModelHealth
  readonly vault: CredentialVault
  readonly runner: FakeRunner
}

export async function build (over: { connection?: ModelConnection, runner?: FakeRunner, key?: string | null, base?: Fetch, caller?: () => string, thinking?: ThinkingStore, unnamed?: true, choice?: () => StoredChoice, onEffort?: ModelProviderDeps['onEffort'] } = {}): Promise<Built> {
  const connection = over.connection ?? CONNECTION
  const vault = createCredentialVault({ path: join(mkdtempSync(join(tmpdir(), 'orivon-model-provider-')), 'credentials.json'), storage: createFakeKeyring() })
  if (over.key !== null) await vault.put(connection.id, over.key ?? 'sk-test-key-0123456789')
  const ledger = createCallLedger({ now: () => NOW })
  const health = createModelHealth(() => NOW)
  const runner = over.runner ?? fakeRunner()
  const deps: ModelProviderDeps = { connection, vault, ledger, health, runner, fetchFor: () => over.base ?? answering(200, '{}'), partiesOf: () => over.unnamed === true ? undefined : ({ caller: over.caller?.() ?? 'https://bisq.eth' }), ...(over.thinking === undefined ? {} : { thinking: over.thinking }), ...(over.choice === undefined ? {} : { choice: over.choice }), ...(over.onEffort === undefined ? {} : { onEffort: over.onEffort }), now: () => NOW }
  return { provider: createModelProvider(deps), ledger, health, vault, runner }
}

/** Reads a stream to its end: the items, the final value, and the error that ended it. */
export async function read (stream: unknown): Promise<{ items: ModelItem[], final?: ModelFinal, error?: { code?: string, platformCode?: string, message: string } }> {
  const iterator = (stream as AsyncIterable<ModelItem, ModelFinal>)[Symbol.asyncIterator]()
  const items: ModelItem[] = []
  try {
    for (;;) {
      const step = await iterator.next()
      if (step.done === true) return { items, final: step.value as ModelFinal }
      items.push(step.value)
    }
  } catch (error) {
    return { items, error: error as { code?: string, platformCode?: string, message: string } }
  }
}
