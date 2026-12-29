// A page the verifier host serves reaches a loopback server exactly as a public page does. Every answer of the host says the page came from the
// public internet (`treat-as-public-address`), whatever loopback address served it, so a name's page never gains the reach of a local page once
// Chromium enforces Local Network Access: such a page is itself served from loopback and would be exempt from those checks otherwise.
// Electron 44 does not enforce them, so today every page reaches loopback, and two things are asserted. The name's page and a page marked public
// (Chromium's address-space override) get the same answer from a loopback service, which diverge if an upgrade starts enforcing the checks and
// the served page is not marked. And the served page's own answer carries the policy, which fails on the day the host stops sending it,
// before the browser enforces anything. docs/open-questions.md tracks the gap.
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { evaluateRetrying } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, navigateToFixture, runPhase } from '../support/e2e-helpers.js'
import { launchPhase, startRig } from './app-update-support.js'

const HOST = '127.0.0.1'
/** The name the site is published under. */
const SITE = 'lna.eth'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS + 60_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** What a page gets from fetching `target`, under a deadline, since evaluate() has none of its own. */
async function fetchFrom (view: { evaluate: <R, A>(fn: (arg: A) => R | Promise<R>, arg: A) => Promise<R> }, target: string): Promise<string> {
  const attempt = view.evaluate(async (url: string) => {
    try {
      const response = await fetch(url)
      return `status ${String(response.status)}: ${await response.text()}`
    } catch (error) {
      return `refused: ${String(error)}`
    }
  }, target)
  return await Promise.race([attempt, new Promise<string>((resolve) => setTimeout(() => { resolve('no answer within 10 s') }, 10_000))])
}

async function listen (handler: Parameters<typeof createServer>[1]): Promise<{ server: Server, port: number }> {
  const server = createServer(handler)
  await new Promise<void>((resolve) => { server.listen(0, HOST, resolve) })
  return { server, port: (server.address() as AddressInfo).port }
}

it('[app:eth-name-loads-verified] a page the verifier host serves reaches a loopback service exactly as a public page does, and its answer says it came from the public internet', async () => {
  await runPhase('served-page-address-space', async (check) => {
    const loopback = await listen((_req, res) => { res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('loopback service') })
    const publicPage = await listen((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>public page</title><body>public</body>') })
    const rig = await startRig({ site: { 'index.html': '<!doctype html><meta charset="utf-8"><title>served page</title><body>served</body>' } }, {})
    let app: Awaited<ReturnType<typeof launchPhase>> | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'site' }, args: [`--ip-address-space-overrides=${HOST}:${String(publicPage.port)}=public`] })
      const served = await navigateToFixture(app, `https://${SITE}/`, 'served page')
      const policy = await evaluateRetrying(served, async () => (await fetch('/')).headers.get('content-security-policy') ?? '')
      check(`the served page's answer says it came from the public internet (${JSON.stringify(policy)})`, policy.includes('treat-as-public-address'))

      const fromName = await fetchFrom(served, `http://${HOST}:${String(loopback.port)}/`)
      const publicView = await navigateToFixture(app, `http://${HOST}:${String(publicPage.port)}/`, 'public page')
      const fromPublic = await fetchFrom(publicView, `http://${HOST}:${String(loopback.port)}/`)
      check(`a served page reaches a loopback service exactly as a public page does (served: ${fromName}; public: ${fromPublic})`, fromName === fromPublic)

      expect(policy).toContain('treat-as-public-address')
      expect(fromName).toBe(fromPublic)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
      loopback.server.close()
      publicPage.server.close()
    }
  })
}, TEST_TIMEOUT_MS)
