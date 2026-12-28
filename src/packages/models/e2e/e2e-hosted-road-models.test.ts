// A hosted model service of the AI models package is reached only at a public address: a key goes to the service by its name, and a name can lead anywhere. The package's sockets are the integration's, held to
// the grant of its declaration, and a pattern that names a public host never reaches this computer or a local network. Here `api.x.ai` leads to a fixture on this computer (the resolver of the launch maps it
// there) and `api.openai.com` is answered by a fixture the run treats as public.
//
// What it proves: a key is not sent to a name that leads to this computer, and the refusal names no address; nothing is kept of it; a service that is let through is connected as ever; a server on this
// computer is connected as ever; the report names no address.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/models/e2e/e2e-hosted-road-models.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { selfSigned } from '../../../../test/support/self-signed.js'
import { startModelServer } from '../../../../test/integrations/model-server.js'
import type { ModelServer } from '../../../../test/integrations/model-server.js'
import { launchModels } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'
import { FIXTURE_KEY, KEYRING_ENV, addConnection, allStored, connectionsPage, reportText, rows, tryConnection } from './models-package-support.js'

const INSIDE = 'api.x.ai'
const PUBLIC = 'api.openai.com'
let dir: string
let run: ModelRun
let page: Page
let inside: ModelServer
let openai: ModelServer
let ollama: ModelServer

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-hosted-road-models-e2e-'))
  const certificate = selfSigned(dir, [INSIDE, PUBLIC])
  inside = await startModelServer({ flavor: 'xai', key: FIXTURE_KEY, tls: certificate })
  openai = await startModelServer({ flavor: 'openai', key: FIXTURE_KEY, tls: certificate })
  ollama = await startModelServer({ flavor: 'ollama' })
  run = await launchModels({
    env: KEYRING_ENV,
    standIns: { dir, certificate, hosts: { [PUBLIC]: openai.port } },
    args: [`--host-resolver-rules=MAP ${INSIDE} 127.0.0.1:${String(inside.port)}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`]
  })
  page = await connectionsPage(run.app)
}, 300_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await Promise.all([inside, openai, ollama].map(async (server) => { await server?.close().catch(() => {}) }))
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:hosted-model-service-judged-by-address] a key is not sent to a hosted name that leads to this computer, and a service that is public and a server on this computer connect as ever', async () => {
  const refused = await tryConnection(run.app, page, { kind: 'xai', name: 'Work xAI', key: FIXTURE_KEY })
  expect(refused).toMatchObject({ ok: false, reason: 'check-failed' })
  expect(JSON.stringify(refused), 'the refusal names no address').not.toMatch(new RegExp(`127\\.0\\.0\\.1|localhost|${String(inside.port)}`))
  expect(inside.requests, 'nothing was sent to the name, and with it no key').toEqual([])
  expect(await rows(page), 'nothing was kept').toEqual([])
  expect(await allStored(page)).not.toContain(FIXTURE_KEY)

  await addConnection(run.app, page, { kind: 'openai', name: 'Work OpenAI', key: FIXTURE_KEY })
  expect(openai.requests.at(-1)?.headers['authorization'], 'the service was asked with the key').toBe(`Bearer ${FIXTURE_KEY}`)
  await addConnection(run.app, page, { kind: 'ollama', name: 'Home Ollama', baseUrl: ollama.baseUrl })
  expect(ollama.requests.length).toBeGreaterThan(0)
  expect(inside.requests).toEqual([])
  expect(await reportText(run.app), 'the report holds no address').not.toMatch(new RegExp(`${String(inside.port)}|${String(openai.port)}|api\\.openai|api\\.x\\.ai`))
}, QA_TEST_TIMEOUT_MS)
