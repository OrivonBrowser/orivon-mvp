// A connection to Anthropic in the real shell, against a fixture of its Messages format (test/integrations/model-server.ts) reached at the service's own
// name, as e2e-model-providers-kinds does. A Claude model the library's catalogue marks as thinking adaptively is asked to think with its summary shown,
// and the summary the fixture streams reaches the integration that asked as `reasoning` items before the text; a model the catalogue does not mark is
// asked as before, with no thinking in the request and no reasoning in the answer.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-model-providers-thinking.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { LedgerEntry } from '../../src/main/standards/model-providers/call-ledger.js'
import { selfSigned } from '../support/self-signed.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { startModelServer } from './model-server.js'
import type { ModelServer } from './model-server.js'
import { FIXTURE_KEY, KEYRING_ENV, addConnection, hook, placeFirst } from './model-provider-support.js'
import { launchModels } from './model-support.js'
import type { ModelRun } from './model-support.js'

const HOST = 'api.anthropic.com'
/** A model the library's catalogue marks as thinking adaptively, and one it names without that mark (it thinks only with a budget, which is never sent). */
const THINKS = 'claude-sonnet-5-5'
const PLAIN = 'claude-sonnet-4-5'

let dir: string
let server: ModelServer
let run: ModelRun
let asker: Awaited<ReturnType<ModelRun['consumer']>>

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-model-thinking-e2e-'))
  const certificate = selfSigned(dir, [HOST])
  server = await startModelServer({ flavor: 'anthropic', key: FIXTURE_KEY, tls: certificate, models: [THINKS, PLAIN] })
  run = await launchModels({
    env: KEYRING_ENV,
    args: [`--host-resolver-rules=${[`MAP ${HOST} 127.0.0.1:${String(server.port)}`, 'MAP * ~NOTFOUND', 'EXCLUDE 127.0.0.1'].join(', ')}`, `--ignore-certificate-errors-spki-list=${certificate.spki}`]
  })
  asker = await run.consumer('model-asker')
  const connection = await addConnection(run.app, { kind: 'anthropic', name: 'Fixture thinking' }, FIXTURE_KEY)
  expect(connection.models.map((model) => model.id)).toEqual([THINKS, PLAIN])
  await placeFirst(run.app, connection.id)
}, 300_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await server?.close().catch(() => {})
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const calls = async (): Promise<readonly LedgerEntry[]> => await hook<readonly LedgerEntry[]>(run.app, 'calls')
const sent = (): Record<string, unknown> => JSON.parse(server.requests.at(-1)?.body ?? '{}') as Record<string, unknown>
const reasoning = (text: string): Record<string, unknown> => ({ type: 'reasoning', text })
const text = (value: string): Record<string, unknown> => ({ type: 'text', text: value })
const usage = { type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } }

it('[app:model-provider-adaptive-claude-model-asks-to-think-and-its-summary-is-read] A Claude model the library marks as thinking adaptively is asked for thinking whose summary is shown, with no effort, no budget and no way to switch it off, and the summary it streams reaches the integration as reasoning items, in order, before the text, while the record of the call holds none of it', async () => {
  server.requests.length = 0
  server.queue('thinking')
  const answer = await run.chat(asker, 'script:plain', { model: THINKS })
  expect(answer.error).toBeNull()
  expect(answer.items).toEqual([reasoning('Weighing '), reasoning('the two options.'), text('Hello'), text(', '), text('world'), usage])
  expect(answer.final).toEqual({ stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } })

  expect(server.requests, 'one request, to the Messages endpoint').toHaveLength(1)
  expect(server.requests[0]).toMatchObject({ method: 'POST', model: THINKS, stream: true })
  expect(server.requests[0]?.path.split('?')[0]).toBe('/v1/messages')
  expect(sent().thinking).toEqual({ type: 'adaptive', display: 'summarized' })
  expect(sent().output_config, 'the model keeps its own effort').toBeUndefined()
  expect(server.requests[0]?.body).not.toMatch(/budget_tokens|disabled|block_binding/)
  expect(server.requests[0]?.headers['anthropic-beta'] ?? '').not.toMatch(/thinking-binding|mid-conversation/)

  expect(JSON.stringify(await calls()), 'the record holds no content, the summary included').not.toContain('Weighing')
  expect((await calls()).at(-1)).toMatchObject({ model: THINKS, outcome: 'end' })
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-claude-model-without-adaptive-thinking-is-asked-as-before] A Claude model the library does not mark as thinking adaptively is sent with no thinking of any kind, and its answer carries no reasoning items', async () => {
  server.requests.length = 0
  const answer = await run.chat(asker, 'script:plain', { model: PLAIN })
  expect(answer.error).toBeNull()
  expect(answer.items).toEqual([text('Hello'), text(', '), text('world'), usage])
  expect(server.requests).toHaveLength(1)
  expect(server.requests[0]).toMatchObject({ model: PLAIN })
  expect(sent().thinking).toBeUndefined()
  expect(sent().output_config).toBeUndefined()
  expect(server.requests[0]?.body).not.toMatch(/thinking|budget_tokens|disabled/)
}, QA_TEST_TIMEOUT_MS)
