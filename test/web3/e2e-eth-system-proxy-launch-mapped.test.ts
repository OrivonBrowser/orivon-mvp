// On a computer whose environment names a manual proxy the bridge carries every session, and the bridge dials a name only to a public
// address. A name the launch's own `--host-resolver-rules` maps to this computer is the person's rule, not a lookup's answer, so the
// bridge's config bypasses it and Chromium reaches the address the launch named; a name the launch maps to a public address is still
// the bridge's and goes by the computer's proxy as any other, and a name on the integration path is still refused by the guard for the
// names the verifier serves (a direct answer is right only for a developer name), never opened by being mapped. Linux only: the other systems have no environment variable to read, so there is nothing to run on a Windows or macOS runner.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-eth-system-proxy-launch-mapped.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { bridgePort, exactly, launchShellOn, proxyEnvironment, reportedMirror, resolved, startLoggingProxy, UNSURE_SHEET, visitReporting, waitForAnswer } from './system-proxy-support.js'
import type { LoggingProxy, Running } from './system-proxy-support.js'

const LINUX = process.platform === 'linux'
const SETUP_TIMEOUT_MS = 240_000
/** A desktop Chromium reads no proxy settings of its own for, so it reads the environment. */
const XFCE = { XDG_CURRENT_DESKTOP: 'XFCE' }
/** A name the launch maps to this computer, one it maps to a public address, and a name on the integration path it maps to this computer. */
const HERE = 'launch-here.test'
const PUBLIC = 'launch-public.test'
const ETH = 'launch-mapped.eth'

let gateway: Awaited<ReturnType<typeof startFixtureGateway>>

beforeAll(async () => {
  gateway = await startFixtureGateway({ site: { 'index.html': '<!doctype html><title>fixture</title>' } })
})

afterAll(async () => {
  await gateway.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

describe.skipIf(!LINUX)('a launch that maps names with --host-resolver-rules, on a computer whose environment carries a manual proxy', () => {
  let proxy: LoggingProxy
  let site: Server
  let running: Running
  let bridge = ''
  let reported: Awaited<ReturnType<typeof reportedMirror>>
  let facts: { here: Awaited<ReturnType<typeof visitReporting>>, viaProxy: Awaited<ReturnType<typeof visitReporting>>, eth: Awaited<ReturnType<typeof visitReporting>>, hereSessions: Record<string, string>, publicSessions: Record<string, string> }

  beforeAll(async () => {
    proxy = await startLoggingProxy({ tunnelPorts: [443] })
    proxy.serve(`${PUBLIC}:8080`, 'through the proxy')
    site = createServer((_request, response) => { response.setHeader('content-type', 'text/html'); response.end('<!doctype html><title>reached here</title>') })
    await new Promise<void>((done) => { site.listen(0, '127.0.0.1', done) })
    const port = (site.address() as AddressInfo).port
    const rules = `--host-resolver-rules=MAP ${HERE} 127.0.0.1, MAP ${ETH} 127.0.0.1, MAP ${PUBLIC} 93.184.216.34, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`
    running = await launchShellOn(gateway, { ...XFCE, ...proxyEnvironment(proxy.url) }, undefined, [rules])
    const { app, chrome } = running
    bridge = `PROXY 127.0.0.1:${String(await bridgePort(app))}`
    await waitForAnswer(app, 'http://ordinary.test:8080/', exactly(bridge), 60_000)
    const here = await visitReporting(app, chrome, `http://${HERE}:${String(port)}/`, 'reached here')
    const viaProxy = await visitReporting(app, chrome, `http://${PUBLIC}:8080/`, 'through the proxy')
    const eth = await visitReporting(app, chrome, `https://${ETH}/`, 'fixture')
    facts = { here, viaProxy, eth, hereSessions: await resolved(app, `http://${HERE}:${String(port)}/`), publicSessions: await resolved(app, `http://${PUBLIC}:8080/`) }
    reported = await reportedMirror(app, chrome)
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await proxy.close()
    await new Promise<void>((done) => { site.close(() => { done() }) })
  })

  it('is carried by the bridge, as any manual proxy in the environment is', () => {
    expect(reported.fact).toEqual({ source: 'environment', mode: 'unsupported', state: 'bridged', reason: 'unsupported' })
  })

  it('opens a name the launch maps to this computer, which the bridge would have refused, and the proxy is never asked about it', () => {
    expect(facts.here.result, JSON.stringify(facts.here)).toBe('page')
    for (const kind of Object.keys(facts.hereSessions)) expect(facts.hereSessions[kind], `${kind} session`).toBe('DIRECT')
    expect(proxy.seen.filter((line) => line.includes(HERE))).toEqual([])
  })

  it('keeps a name the launch maps to a public address with the bridge, which carries it through the computer\'s proxy', () => {
    expect(facts.viaProxy.result, JSON.stringify(facts.viaProxy)).toBe('page')
    expect(proxy.seen).toContain(`GET http://${PUBLIC}:8080/`)
    for (const kind of Object.keys(facts.publicSessions)) expect(facts.publicSessions[kind], `${kind} session`).toBe(bridge)
  })

  it('does not open a name on the integration path by its being mapped: the guard refuses the direct answer, and nothing is reached', () => {
    expect(facts.eth.result, JSON.stringify(facts.eth)).toBe('error')
    expect(facts.eth.sheet).toBe(UNSURE_SHEET)
    expect(proxy.seen.filter((line) => line.includes(ETH))).toEqual([])
  })
})
