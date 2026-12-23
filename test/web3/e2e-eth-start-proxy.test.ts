// A start that names a proxy of its own (`--proxy-server`) outranks the computer's setting in Chromium, so it is the base Orivon composes
// the sessions' script over: an ordinary site goes to that proxy, and a name on the integration path (`.eth`) goes to the name front and
// the verifier, which the start's proxy never sees: no `CONNECT`, no request, no lookup. Where the environment names another proxy as the
// computer's (Linux), that one is asked for nothing at all. The report names the start as the source of the setting, and the sessions
// answer the front for the name and the start's proxy for the site.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-eth-start-proxy.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { startRig } from './app-update-support.js'
import type { Rig } from './app-update-support.js'
import { launchShellOn, nameFrontAnswer, ORDINARY, proxyEnvironment, reportedMirror, resolved, startLoggingProxy, tunnelsOpened, verifierNames, visitReporting } from './system-proxy-support.js'
import type { LoggingProxy, Running, Visit } from './system-proxy-support.js'

const SITE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>verified fixture</title><body>verified</body>' }
/** Chromium reads the environment for the computer's proxy only on Linux without a desktop proxy setting. */
const LINUX = process.platform === 'linux'
const SETUP_TIMEOUT_MS = 240_000

let rig: Rig

beforeAll(async () => { rig = await startRig({ site: SITE }, {}) })

afterAll(async () => {
  await rig.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Waits until every kind of session answers `url` as `expected`, which is how the start's proxy and the composed script show on all of them. */
async function sessionsAnswer (running: Running, url: string, expected: string): Promise<Record<string, string>> {
  let last: Record<string, string> = {}
  const settled = await waitFor(async () => { last = await resolved(running.app, url); return Object.values(last).every((answer) => answer === expected) }, 20_000)
  if (!settled) throw new Error(`the sessions answer ${JSON.stringify(last)} for ${url}, not ${expected}`)
  return last
}

describe('a start that names a proxy of its own', () => {
  let started: LoggingProxy
  let computer: LoggingProxy
  let running: Running
  let facts: { ordinary: Visit, eth: Visit, mirror: Awaited<ReturnType<typeof reportedMirror>>, front: string, ordinarySessions: Record<string, string>, ethSessions: Record<string, string> }

  beforeAll(async () => {
    started = await startLoggingProxy({ content: rig.gateway })
    started.serve('ordinary.test:8080', 'ordinary via the proxy')
    computer = await startLoggingProxy({ content: rig.gateway })
    computer.serve('ordinary.test:8080', 'ordinary via the computer\'s proxy')
    // A desktop Chromium reads no proxy settings of its own for, so on Linux it reads the environment: the computer's proxy is the second one.
    running = await launchShellOn(rig.gateway, { XDG_CURRENT_DESKTOP: 'XFCE', ...proxyEnvironment(computer.url) }, undefined, [HERMETIC_RESOLVER, `--proxy-server=127.0.0.1:${String(started.port)}`])
    const { app, chrome } = running
    const front = await nameFrontAnswer(app)
    const ethSessions = await sessionsAnswer(running, 'https://fixture.eth/', front)
    const ordinarySessions = await sessionsAnswer(running, 'https://ordinary.test/', `PROXY 127.0.0.1:${String(started.port)}`)
    const ordinary = await visitReporting(app, chrome, ORDINARY, 'ordinary via the proxy')
    const eth = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
    facts = { ordinary, eth, mirror: await reportedMirror(app, chrome), front, ordinarySessions, ethSessions }
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await started.close()
    await computer.close()
  })

  it('carries an ordinary site through the start\'s proxy, which is asked for it', () => {
    expect(facts.ordinary.result, JSON.stringify(facts.ordinary)).toBe('page')
    expect(started.seen).toContain(`GET ${ORDINARY}`)
  })

  it('opens a .eth name at the verifier: the name front carries it and the start\'s proxy sees no tunnel, request or name', () => {
    expect(facts.eth.result, JSON.stringify(facts.eth)).toBe('page')
    expect(verifierNames(started.seen)).toEqual([])
    expect(tunnelsOpened(started.seen)).toEqual([])
  })

  it('has sessions of every kind that answer the name front for the name and the start\'s proxy for the site', () => {
    expect(Object.keys(facts.ethSessions).length).toBeGreaterThan(1)
    expect(Object.values(facts.ethSessions)).toEqual(Object.values(facts.ethSessions).map(() => facts.front))
    expect(Object.values(facts.ordinarySessions)).toEqual(Object.values(facts.ordinarySessions).map(() => `PROXY 127.0.0.1:${String(started.port)}`))
  })

  it('says in the report that the start is where the setting came from, and that it is composed', () => {
    expect(facts.mirror.fact).toEqual({ source: 'start', mode: 'manual', state: 'mirrored', reason: 'copied' })
    expect(facts.mirror.detail).toMatchObject({ config: 'composed', composedFrom: 'manual', check: 'agrees' })
  })

  it.skipIf(!LINUX)('never asks the proxy the environment names as the computer\'s, for the site or the name', () => {
    expect(computer.seen.filter((line) => !line.includes('gvt1.com'))).toEqual([])
  })
})
