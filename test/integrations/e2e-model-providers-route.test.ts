// Where a model call leaves the computer, from the real shell. A hosted connection is asked by the route the browser chose for its own requests: with the
// whole browser on the person's SOCKS5 tunnel the call goes through it, to a name the tunnel resolves (a decoy on the address the local resolver gives that name
// is never reached). A connection to a server of this computer is asked directly at the address the person gave, and the tunnel never carries it.
//
// Two launches on one profile: the first installs the site and adds the connections, the second runs with the tunnel on.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-model-providers-route.test.ts
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { LedgerEntry } from '../../src/main/standards/model-providers/call-ledger.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { profileOf } from '../web3/app-update-support.js'
import { startModelServer } from './model-server.js'
import type { ModelServer } from './model-server.js'
import { FIXTURE_KEY, KEYRING_ENV, addConnection, connectionTo, hook, placeFirst } from './model-provider-support.js'
import { launchModels } from './model-support.js'
import type { ModelRun } from './model-support.js'

const HOST = 'models.socks.test'
let dir: string
let hosted: ModelServer
let decoy: ModelServer
let home: ModelServer
let socks: Socks5Fixture
let first: ModelRun | undefined
let run: ModelRun | undefined
let asker: Awaited<ReturnType<ModelRun['consumer']>>
let profile = ''
let hostedPort = 0

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-model-providers-route-e2e-'))
  const certificate = selfSigned(dir, [HOST])
  hosted = await startModelServer({ tls: certificate, host: HOST, models: ['hosted-small'] })
  decoy = await startModelServer({ tls: certificate, host: HOST, models: ['hosted-small'] })
  home = await startModelServer({ models: ['home-small'] })
  hostedPort = decoy.port
  socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { [`${HOST}:${String(decoy.port)}`]: { host: '127.0.0.1', port: hosted.port } } })
  const args = [`--host-resolver-rules=MAP ${HOST} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, `--ignore-certificate-errors-spki-list=${certificate.spki}`]

  first = await launchModels({ env: KEYRING_ENV, args })
  const service = await addConnection(first.app, connectionTo(`https://${HOST}:${String(decoy.port)}/v1`, { name: 'Hosted service' }), FIXTURE_KEY)
  const local = await addConnection(first.app, connectionTo(home.baseUrl, { name: 'Home server' }), undefined)
  await placeFirst(first.app, local.id)
  await placeFirst(first.app, service.id)
  profile = profileOf(first.app)
  await closeElectron(first.app, { keepProfile: true })
  // Adding a connection checked it with its model list, over the local resolver; the calls under test are the ones made after this.
  for (const each of [hosted, decoy, home]) each.requests.length = 0

  const file = join(profile, 'settings.json')
  const settings = JSON.parse(readFileSync(file, 'utf8')) as { version: number, values: Record<string, unknown> }
  settings.values = { ...settings.values, 'network.tunnel.everywhere': true, 'network.route.kind': 'socks5', 'network.route.proxy': `127.0.0.1:${String(socks.port)}` }
  writeFileSync(file, JSON.stringify(settings))
  run = await launchModels({ env: KEYRING_ENV, args, reuse: profile, rig: first.rig })
  asker = await run.consumer('model-asker')
}, 400_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await first?.rig.close().catch(() => {})
  await Promise.all([hosted?.close(), decoy?.close(), home?.close(), socks?.close()].map(async (done) => { await done?.catch(() => {}) }))
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const text = (value: string): Record<string, unknown> => ({ type: 'text', text: value })
const calls = async (): Promise<readonly LedgerEntry[]> => await hook<readonly LedgerEntry[]>(run!.app, 'calls')

it('[app:model-provider-hosted-call-follows-the-tunnel] with the whole browser on the tunnel the person chose, a hosted connection is asked through it: the tunnel is asked for the name of the service, and the address the local resolver gives that name is never reached', async () => {
  const answer = await run!.chat(asker, 'script:plain', { model: 'hosted-small' })
  expect(answer.error).toBeNull()
  expect(answer.items.filter((item) => item.type === 'text')).toEqual([text('Hello'), text(', '), text('world')])
  const asked = socks.requests.filter((request) => request.destination === HOST && request.port === hostedPort)
  expect(asked.length, `the tunnel was asked for the service: ${JSON.stringify(socks.requests)}`).toBeGreaterThan(0)
  expect(asked.every((request) => request.addressType === 'domain'), 'the name went to the tunnel unresolved').toBe(true)
  expect(hosted.requests).toHaveLength(1)
  expect(hosted.requests[0]).toMatchObject({ authorization: `Bearer ${FIXTURE_KEY}`, model: 'hosted-small', stream: true })
  expect(decoy.requests, 'nothing went to the address the local resolver gives the name').toEqual([])
  expect((await calls()).at(-1)).toMatchObject({ model: 'hosted-small', destination: `https://${HOST}:${String(hostedPort)}`, outcome: 'end' })
}, QA_TEST_TIMEOUT_MS)

it('[app:model-provider-local-server-is-asked-directly] a connection to a server of this computer is asked at the address the person gave, never through the tunnel, with no key sent that was not given', async () => {
  const before = socks.requests.length
  const answer = await run!.chat(asker, 'script:plain', { model: 'home-small' })
  expect(answer.error).toBeNull()
  expect(answer.items.filter((item) => item.type === 'text')).toEqual([text('Hello'), text(', '), text('world')])
  expect(home.requests).toHaveLength(1)
  expect(home.requests[0]).toMatchObject({ method: 'POST', path: '/v1/chat/completions', model: 'home-small', stream: true })
  expect(home.requests[0]?.authorization, 'the placeholder the library needs, not a key of the person\'s').not.toContain(FIXTURE_KEY)
  expect(socks.requests.slice(before).filter((request) => request.port === home.port), 'the tunnel carried none of it').toEqual([])
  expect((await calls()).at(-1)).toMatchObject({ model: 'home-small', destination: `http://127.0.0.1:${String(home.port)}`, outcome: 'end' })
}, QA_TEST_TIMEOUT_MS)
