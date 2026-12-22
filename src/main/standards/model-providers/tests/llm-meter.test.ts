// What a call of `LLM_0_1` that ends with no report from its provider is counted for, from the provider's side: the output a request that names no limit
// may be answered with is the one the module's meter counts, and each connection declares what its service adds to every call.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startModelServer } from '../../../../../test/integrations/model-server.ts'
import type { ModelServer } from '../../../../../test/integrations/model-server.ts'
import { createOfficialRegistry } from '../../../../standards/official/index.js'
import { createFakeKeyring } from '../../../passwords/dev-password-storage.js'
import { createCallLedger } from '../call-ledger.js'
import type { ModelConnection } from '../connection.js'
import { createCredentialVault } from '../../../keyring/credential-vault.js'
import { createModelHealth } from '../model-health.js'
import { createModelProvider } from '../model-provider.js'
import { ADDED_TOKENS, DEFAULT_OUTPUT_TOKENS } from '../model-types.js'
import type { ModelRequest } from '../model-types.js'
import { createPiRunner } from '../pi-bridge.js'
import { NOW, build, context, read } from './provider-support.js'

const KEY = 'sk-placeholder-0123456789'
let server: ModelServer
let connection: ModelConnection

beforeAll(async () => {
  server = await startModelServer()
  connection = { id: 'model-0123456789ab', kind: 'openai-compatible', name: 'Fixture', baseUrl: server.baseUrl, billing: 'none', addedAt: NOW, refreshedAt: NOW,
    models: [{ id: 'fixture-large', name: 'Fixture large', contextTokens: 200000, outputTokens: 64000, tools: true, images: false }] }
})
afterAll(async () => { await server.close() })
beforeEach(() => { server.requests.length = 0 })

async function limitSentFor (extra: Partial<ModelRequest>): Promise<unknown> {
  const vault = createCredentialVault({ path: join(mkdtempSync(join(tmpdir(), 'orivon-llm-meter-')), 'credentials.json'), storage: createFakeKeyring() })
  await vault.put(connection.id, KEY)
  const made = createModelProvider({ connection, vault, ledger: createCallLedger({ now: Date.now }), health: createModelHealth(Date.now), runner: createPiRunner(), fetchFor: () => globalThis.fetch, partiesOf: () => ({ caller: 'https://bisq.eth' }), now: Date.now })
  const request: ModelRequest = { input: [{ role: 'user', parts: [{ type: 'text', text: 'script:plain' }] }], ...extra }
  await read(await made.call('LLM_0_1', 'respond', [request], context({ deadlineAt: Date.now() + 30_000 })))
  return (JSON.parse(server.requests.at(-1)?.body ?? '{}') as { max_tokens?: unknown }).max_tokens
}

describe('the output a request may be answered with', () => {
  it('is what the module\'s meter counts a request that names no limit at', () => {
    expect(createOfficialRegistry().meterOf('LLM_0_1', 'respond')?.boundDefault).toBe(DEFAULT_OUTPUT_TOKENS)
  })

  it('is that default when the request names none, though the model could write far more', async () => {
    expect(await limitSentFor({})).toBe(DEFAULT_OUTPUT_TOKENS)
  })

  it('is the limit the request names, up to what the model can write', async () => {
    expect(await limitSentFor({ maxOutputTokens: 100 })).toBe(100)
    expect(await limitSentFor({ maxOutputTokens: 20_000 })).toBe(20_000)
    expect(await limitSentFor({ maxOutputTokens: 900_000 })).toBe(64_000)
  })
})

describe('what a connection adds to every call', () => {
  it('is declared by its provider, at no less than the most the largest prompt for tools any hosted service documents', async () => {
    const built = await build()
    expect(built.provider.meterOverhead).toBe(ADDED_TOKENS)
    expect(ADDED_TOKENS).toBeGreaterThanOrEqual(804)
  })
})
