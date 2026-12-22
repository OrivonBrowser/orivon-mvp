// Where a model call of the AI models package leaves the computer, from the real shell. A hosted connection is asked by the route the person set for nodes, which is the integration's: with the browser and its nodes on the
// person's SOCKS5 tunnel the call goes through it, to a name the tunnel resolves (the stand-in that answers that name without a tunnel is never reached). A connection to a server of this computer is asked
// directly at the address the person gave, and the tunnel never carries it.
//
// Two launches on one profile: the first installs the site and adds the connections, the second runs with the tunnel on.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/models/e2e/e2e-model-providers-route.test.ts
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { selfSigned } from '../../../../test/support/self-signed.js'
import { profileOf } from '../../../../test/web3/app-update-support.js'
import { startModelServer } from '../../../../test/integrations/model-server.js'
import type { ModelServer } from '../../../../test/integrations/model-server.js'
import { FIXTURE_KEY, KEYRING_ENV, addConnection, connectionsPage, orderFirst, placePackageFirst } from './models-package-support.js'
import { launchModels } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

const HOST = 'api.openai.com'
let dir: string
let hosted: ModelServer
let decoy: ModelServer
let home: ModelServer
let socks: Socks5Fixture
let first: ModelRun | undefined
let run: ModelRun | undefined
let asker: Awaited<ReturnType<ModelRun['consumer']>>
let profile = ''

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-model-providers-route-e2e-'))
  const certificate = selfSigned(dir, [HOST])
  hosted = await startModelServer({ flavor: 'openai', tls: certificate })
  decoy = await startModelServer({ flavor: 'openai', tls: certificate })
  home = await startModelServer({ models: ['home-small'] })
  socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { [`${HOST}:443`]: { host: '127.0.0.1', port: hosted.port } } })
  const standIns = { dir, certificate, hosts: { [HOST]: decoy.port } }

  first = await launchModels({ env: KEYRING_ENV, standIns })
  const page = await connectionsPage(first.app)
  const local = await addConnection(first.app, page, { kind: 'openai-compatible', name: 'Home server', baseUrl: home.baseUrl })
  const service = await addConnection(first.app, page, { kind: 'openai', name: 'Hosted service', key: FIXTURE_KEY })
  await orderFirst(page, local.id)
  await orderFirst(page, service.id)
  await placePackageFirst(first.app)
  profile = profileOf(first.app)
  await closeElectron(first.app, { keepProfile: true })
  // Adding a connection checked it with its model list, over the local resolver; the calls under test are the ones made after this.
  for (const each of [hosted, decoy, home]) each.requests.length = 0

  const file = join(profile, 'settings.json')
  const settings = JSON.parse(readFileSync(file, 'utf8')) as { version: number, values: Record<string, unknown> }
  settings.values = { ...settings.values, 'network.tunnel.everywhere': true, 'network.tunnel.nodes': true, 'network.route.kind': 'socks5', 'network.route.proxy': `127.0.0.1:${String(socks.port)}` }
  writeFileSync(file, JSON.stringify(settings))
  run = await launchModels({ env: KEYRING_ENV, standIns, reuse: profile, rig: first.rig })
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

it('[app:model-provider-hosted-call-follows-the-tunnel] with the browser and its nodes on the tunnel the person chose, a hosted connection is asked through it: the tunnel is asked for the name of the service, and the address the local resolver gives that name is never reached', async () => {
  const answer = await run!.chat(asker, 'script:plain', { model: 'gpt-4o' })
  expect(answer.error).toBeNull()
  expect(answer.items.filter((item) => item.type === 'text')).toEqual([text('Hello'), text(', '), text('world')])
  const asked = socks.requests.filter((request) => request.destination === HOST && request.port === 443)
  expect(asked.length, `the tunnel was asked for the service: ${JSON.stringify(socks.requests)}`).toBeGreaterThan(0)
  expect(asked.every((request) => request.addressType === 'domain'), 'the name went to the tunnel unresolved').toBe(true)
  expect(hosted.requests).toHaveLength(1)
  expect(hosted.requests[0]).toMatchObject({ authorization: `Bearer ${FIXTURE_KEY}`, model: 'gpt-4o', stream: true })
  expect(decoy.requests, 'nothing went to the server that answers the name with no tunnel').toEqual([])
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
}, QA_TEST_TIMEOUT_MS)
