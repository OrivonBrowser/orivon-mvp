// What an app hears of a name nobody could look up: that it may try again, and not that the name does not exist. A program that
// retries only the first (`EAI_AGAIN`) would otherwise give up for good when the network is away for a moment. Chromium's resolver
// is sent to a DNS server that refuses the connection, as one out of reach does.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-lookup-without-an-answer.test.ts
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import type { Orivon } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { appManifest, grantApp, pageCall, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'

let app: ElectronApplication
let server: AppServer
let view: Page

beforeAll(async () => {
  server = await startAppServer()
  const launched = await launchShell({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE *.unanswered.test'] })
  app = launched.app
  await grantApp(app, server.origin, appManifest('lookup', { net: { tcp: { connect: ['*:*'] } } }), [{ capability: 'tcp.connect', patterns: ['*:*'] }])
  view = await visit(app, launched.chrome, `${server.origin}/`)
}, 120_000)

afterAll(async () => {
  await closeElectron(app)
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:lookup-nobody-answered-may-be-tried-again] a lookup with no answer is `unreachable` with `EAI_AGAIN`, for a lookup and a dial, and a name that does not exist says so', async () => {
  const closed = createServer()
  await new Promise<void>((resolve) => { closed.listen(0, '127.0.0.1', resolve) })
  const { port } = closed.address() as AddressInfo
  await new Promise<void>((resolve) => { closed.close(() => { resolve() }) })
  await app.evaluate(({ app: electron }, dns) => { electron.configureHostResolver({ secureDnsMode: 'secure', secureDnsServers: [dns] }) }, `https://127.0.0.1:${String(port)}/dns-query`)
  const answers = await pageCall(server, view, async () => {
    const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
    const said = async (call: Promise<unknown>): Promise<unknown> => await call.then(() => 'answered', ({ code, platformCode }: { code: string, platformCode?: string }) => [code, platformCode])
    return [
      await said(net.lookup({ hostname: 'there.unanswered.test' })), await said(net.connect({ host: 'there.unanswered.test', port: 443 })),
      await said(net.lookup({ hostname: 'gone.test' })), await said(net.connect({ host: 'gone.test', port: 443 }))
    ]
  })
  expect(answers).toEqual([['unreachable', 'EAI_AGAIN'], ['unreachable', 'EAI_AGAIN'], ['unreachable', 'net::ERR_NAME_NOT_RESOLVED'], ['unreachable', 'net::ERR_NAME_NOT_RESOLVED']])
}, QA_TEST_TIMEOUT_MS)
