// A computer whose desktop only says to look for a proxy script (GNOME's automatic mode with no address), on a network that serves one at
// `wpad`: Chromium finds it by itself, and Orivon finds the same script in the way Chromium would (`wpad` under the computer's DNS search
// domain) and copies it, so a name the verifier serves reaches the verifier while every ordinary site takes the answer the script gives. The
// script goes to one proxy for every host, so the copy agrees with Chromium's own answer. `--host-resolver-rules` serves `wpad` and
// `wpad.<domain>` from a server of the test's own, since a test cannot hold port 80 or the network's DNS.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-eth-system-proxy-discovered-script.test.ts
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { gnomeDetectProxy, launchShellOn, ORDINARY, report, reportedMirror, resolved, startLoggingProxy, startScriptServer, visitReporting } from './system-proxy-support.js'
import type { LoggingProxy, Running, ScriptServer } from './system-proxy-support.js'

const LINUX = process.platform === 'linux'
const SETUP_TIMEOUT_MS = 300_000

/** The DNS search domain this computer's resolver applies to a name of one label, which is where Orivon looks for `wpad` on Linux; undefined where it has none. */
function searchDomain (): string | undefined {
  let found: string | undefined
  try {
    for (const line of readFileSync('/etc/resolv.conf', 'utf8').split('\n')) found = /^(?:search|domain)[ \t]+(\S+)/.exec(line)?.[1] ?? found
  } catch {
    return undefined
  }
  const domain = found?.toLowerCase().replace(/\.+$/, '')
  return domain !== undefined && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(domain) ? domain : undefined
}

const DOMAIN = searchDomain()

/** The same answer to every question, so the copy agrees with Chromium's own session. */
const script = (port: number): string => `function FindProxyForURL(url, host) { return "PROXY 127.0.0.1:${String(port)}" }`

let scratch = ''
let gateway: Awaited<ReturnType<typeof startFixtureGateway>>

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'orivon-discovered-script-'))
  gateway = await startFixtureGateway({ site: { 'index.html': '<!doctype html><meta charset="utf-8"><title>verified fixture</title><body>verified</body>' } })
})

afterAll(async () => {
  await gateway.close()
  rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

describe.skipIf(!LINUX || DOMAIN === undefined)('a computer that finds its own proxy script', () => {
  let proxy: LoggingProxy
  let scripts: ScriptServer
  let running: Running
  let reported: Awaited<ReturnType<typeof reportedMirror>>
  let facts: {
    ordinary: Awaited<ReturnType<typeof visitReporting>>
    eth: Awaited<ReturnType<typeof visitReporting>>
    ordinarySessions: Record<string, string>
  }

  beforeAll(async () => {
    proxy = await startLoggingProxy()
    proxy.serve('ordinary.test:8080', 'ordinary via the proxy')
    scripts = await startScriptServer()
    scripts.serve(script(proxy.port))
    const served = new URL(scripts.url).port
    const rules = `--host-resolver-rules=MAP wpad 127.0.0.1:${served}, MAP wpad.${DOMAIN ?? ''} 127.0.0.1:${served}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`
    running = await launchShellOn(gateway, gnomeDetectProxy(mkdtempSync(join(scratch, 'desktop-'))).env, undefined, rules)
    const { app, chrome } = running
    const copied = await waitFor(() => mainOutput(app).includes('system proxy: copied (gnome, detect, copied)'), 90_000)
    if (!copied) throw new Error('the mirror never copied the script the computer found')
    facts = {
      ordinary: await visitReporting(app, chrome, ORDINARY, 'ordinary via the proxy'),
      eth: await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture'),
      ordinarySessions: await resolved(app, 'https://ordinary.test/')
    }
    reported = await reportedMirror(app, chrome)
    report('a script the computer finds', { ...facts, mirror: reported.detail, lines: reported.lines, asked: scripts.asked(), proxySaw: proxy.seen.filter((line) => !line.includes('gvt1.com')) })
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await proxy.close()
    await scripts.close()
  }, 60_000)

  it('has copied the script it found, which the report says, and the sessions are not on the bridge', () => {
    expect(reported.detail).toMatchObject({ source: 'gnome', mode: 'detect', state: 'mirrored', reason: 'copied', config: 'composed', composedFrom: 'discovered', check: 'agrees' })
    expect(reported.detail?.sessions?.bridge ?? 0).toBe(0)
    expect(reported.detail?.sessions?.composed ?? 0).toBeGreaterThan(0)
    expect(mainOutput(running.app)).toContain('[route] proxy script search: found a script')
  })

  it('found the script at wpad, which Chromium asked for too', () => {
    expect(scripts.asked(), 'Chromium\'s own session and Orivon\'s search each ask the server').toBeGreaterThanOrEqual(2)
  })

  it('sends an ordinary site where the script says, and the verifier\'s names to the verifier', () => {
    expect(facts.ordinary.result, JSON.stringify(facts.ordinary)).toBe('page')
    expect(proxy.seen.some((line) => line.includes('ordinary.test'))).toBe(true)
    expect(Object.values(facts.ordinarySessions)).toEqual(Object.values(facts.ordinarySessions).map(() => `PROXY 127.0.0.1:${String(proxy.port)}`))
    expect(facts.eth.result, JSON.stringify(facts.eth)).toBe('page')
    expect(proxy.seen.filter((line) => line.includes('.eth'))).toEqual([])
  })
})
