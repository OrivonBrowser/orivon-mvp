// Behind a manual proxy in GNOME's, KDE's, Windows' or macOS's settings (Windows': written as Internet Options writes it, or by a tool
// that writes only the values or only the connection blob), Orivon copies the proxy into its sessions with the names the verifier serves
// left out: a .eth name opens and the proxy is never asked about it, an ordinary site is still served through the proxy, the system's
// own exceptions still apply, and a proxy that is moved, turned off or turned on again is followed without a restart. Where the
// settings cannot be read or carried, the bridge carries them (a .eth name opens through it, with the proxy never asked about it) and the report says why; a Linux computer with neither
// GNOME's nor KDE's settings and no proxy variable has no proxy, composed over DIRECT like any other. The proxy is a forward proxy on
// loopback that logs every `CONNECT` and every plain-HTTP request. The macOS cases change the runner's own network settings with `networksetup`, so
// they run only on GitHub's runner (`node scripts/ci/cross-os.mjs --systems macos --specs test/web3/e2e-eth-system-proxy-mirror.test.ts`).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-eth-system-proxy-mirror.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { startRig } from './app-update-support.js'
import type { Rig } from './app-update-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { gnomeProxy, kdeProxy, launchShellOn, macosProxy, ORDINARY, refusalLines, report, reportedMirror, resolved, startLoggingProxy, tunnelsOpened, verifierNames, visitReporting, waitForAnswer, windowsAutoDetect, windowsManualProxy, exactly, nameFrontAnswer } from './system-proxy-support.js'
import type { LoggingProxy, MacosProxy, Running, WindowsProxyForm } from './system-proxy-support.js'
import { ALL_BUT_ROOT_DOT_RESOLVER, readNetLog, startNetLog, stopNetLog } from './root-dot-support.js'
import type { NetLogFacts } from './root-dot-support.js'

const SITE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>verified fixture</title><body>verified</body>' }
const LINUX = process.platform === 'linux'
const WINDOWS = process.platform === 'win32'
const MACOS = process.platform === 'darwin'
/** The macOS cases write the computer's network settings, so they run only on a runner that is thrown away. */
const ON_RUNNER = MACOS && process.env['GITHUB_ACTIONS'] === 'true'
const SETUP_TIMEOUT_MS = 240_000
/** Longer than the 30 s between two reads of the settings. */
const READ_WAIT_MS = 45_000
/** What the system's exceptions cover that no implicit rule does. */
const EXCEPTIONS = ['localhost', '127.0.0.0/8', '::1', '*.lan.test']
/** The same on Windows, with the exception Windows adds to a list for every name without a dot. */
const WINDOWS_EXCEPTIONS = '<local>;*.lan.test'
/** The exceptions macOS ships, and one more. */
const MACOS_EXCEPTIONS = ['*.local', '169.254/16', '*.lan.test']

let scratch = ''
let rig: Rig

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'orivon-system-proxy-mirror-'))
  rig = await startRig({ site: SITE }, {})
})

afterAll(async () => {
  await rig.close()
  rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Under a resolver that hides every name but the root-dot spelling, so a lookup of it would show in the net log. */
const launchShell = async (env: Record<string, string>): Promise<Running> => await launchShellOn(rig, env, undefined, ALL_BUT_ROOT_DOT_RESOLVER)

/** The desktop's proxy settings for a launch of its own, pointing at `port`. */
const desktopProxy = (port: number): ReturnType<typeof gnomeProxy> => gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), port, EXCEPTIONS)

/** A computer's proxy as the settings window or a tool would change it, in whatever form the computer keeps it. */
interface ProxySettings {
  readonly env: Record<string, string>
  readonly write: (port: number) => void
  readonly off: () => void
  readonly restore: () => void
}

const windowsProxy = (form: WindowsProxyForm, port: number, detect: boolean): ProxySettings => {
  const proxy = windowsManualProxy(form, { server: `127.0.0.1:${String(port)}`, bypass: WINDOWS_EXCEPTIONS, detect })
  return { env: {}, write: (next) => { proxy.write({ server: `127.0.0.1:${String(next)}`, bypass: WINDOWS_EXCEPTIONS, detect }) }, off: proxy.off, restore: proxy.restore }
}

/** The computers whose settings carry a manual proxy, and the source the report names for each. */
const COMPUTERS: ReadonlyArray<{ readonly name: string, readonly source: string, readonly applies: boolean, readonly set: (port: number) => ProxySettings }> = [
  { name: 'GNOME settings', source: 'gnome', applies: LINUX, set: (port) => ({ ...desktopProxy(port), restore: () => {} }) },
  { name: 'Windows settings, written as Internet Options writes them,', source: 'windows', applies: WINDOWS, set: (port) => windowsProxy('both', port, false) },
  { name: 'Windows settings, written as values only,', source: 'windows', applies: WINDOWS, set: (port) => windowsProxy('values', port, false) },
  { name: 'Windows settings, written as the connection blob only,', source: 'windows', applies: WINDOWS, set: (port) => windowsProxy('blob', port, false) },
  { name: 'Windows settings, with detection on beside the proxy,', source: 'windows', applies: WINDOWS, set: (port) => windowsProxy('both', port, true) }
]

/** Waits until the sessions carry a copy of the proxy at `port`: the proxy answers for an ordinary name and the name front for a .eth name. Chromium follows a proxy turned on by itself before that, and the guard refuses a name meanwhile. */
async function waitForCopy (app: ElectronApplication, port: number): Promise<void> {
  await waitForAnswer(app, 'https://ordinary.test/', new RegExp(`^PROXY 127\\.0\\.0\\.1:${String(port)}$`))
  await waitForAnswer(app, 'https://fixture.eth/', exactly(await nameFrontAnswer(app)))
}

/** Waits until every session kind answers `url` as `expected` says. A partition is made the first time it is named and its proxy is set a moment later (the guard waits for that), so the facts about the profiles are read once each has taken the copy. */
async function waitForEverySession (app: ElectronApplication, url: string, expected: RegExp): Promise<void> {
  let last: Record<string, string> = {}
  const settled = await waitFor(async () => { last = await resolved(app, url); return Object.values(last).every((answer) => expected.test(answer)) }, 15_000)
  if (!settled) throw new Error(`the sessions still answer ${JSON.stringify(last)} for ${url}`)
}

/** Has `proxy` answer for the ordinary address with a page of this title, so a visit shows which proxy served it. */
const serveOrdinary = (proxy: LoggingProxy, title: string): void => { proxy.serve('ordinary.test:8080', title) }

/** What the composed script answers for a name the name front carries, in the launch the describe block under way started. */
let front = ''

for (const computer of COMPUTERS) describe.skipIf(!computer.applies)(`a computer whose ${computer.name} carry a manual proxy`, () => {
  let first: LoggingProxy
  let second: LoggingProxy
  let desktop: ProxySettings
  let running: Running
  let reported: Awaited<ReturnType<typeof reportedMirror>>
  let facts: { ordinary: Awaited<ReturnType<typeof visitReporting>>, eth: Awaited<ReturnType<typeof visitReporting>>, eth2: Record<string, string>, rootDot: Record<string, string>, ordinarySessions: Record<string, string>, exempt: Record<string, string>, local: Record<string, string>, fromMain: string, refusals: string[], rootDotFetch: string, rootDotRefusals: string[], rootDotLog: NetLogFacts }

  beforeAll(async () => {
    first = await startLoggingProxy({ content: rig.gateway })
    second = await startLoggingProxy({ content: rig.gateway })
    serveOrdinary(first, 'ordinary via the first proxy')
    serveOrdinary(second, 'ordinary via the second proxy')
    desktop = computer.set(first.port)
    running = await launchShell(desktop.env)
    const { app, chrome } = running
    front = await nameFrontAnswer(app)
    await waitForEverySession(app, 'https://fixture.eth/', exactly(front))
    const ordinary = await visitReporting(app, chrome, ORDINARY, 'ordinary via the first proxy')
    const eth = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
    const fromMain = await app.evaluate(async ({ net }) => { try { const response = await net.fetch('https://fixture.eth/'); return `status ${String(response.status)}` } catch (error) { return String(error) } })
    const refusals = refusalLines(app)
    // The address bar drops a root dot, so the spelling is asked for by the shell's own fetch, after the refusals above are taken: its refusal is the only one after them.
    const netLogPath = join(scratch, 'mirror-root-dot-net.json')
    await startNetLog(app, netLogPath)
    const rootDotFetch = await app.evaluate(async ({ net }) => { try { const response = await net.fetch('https://fixture.eth./'); return `status ${String(response.status)}` } catch (error) { return String(error) } })
    await stopNetLog(app)
    facts = {
      ordinary,
      eth,
      eth2: await resolved(app, 'https://fixture.eth/'),
      rootDot: await resolved(app, 'https://fixture.eth./'),
      ordinarySessions: await resolved(app, 'https://ordinary.test/'),
      exempt: await resolved(app, 'http://printer.lan.test/'),
      local: await resolved(app, 'http://intranet/'),
      fromMain,
      refusals,
      rootDotFetch,
      rootDotRefusals: refusalLines(app).slice(refusals.length),
      rootDotLog: await readNetLog(netLogPath, 'fixture.eth.')
    }
    reported = await reportedMirror(app, chrome)
    report(`manual proxy, ${computer.name}`, { ...facts, mirror: reported.fact, lines: reported.lines, firstSaw: first.seen.filter((line) => !line.includes('gvt1.com')) })
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await first.close()
    await second.close()
    desktop.restore()
  })

  it('serves an ordinary site through the proxy and a .eth name from the verifier, which the proxy is never asked about', () => {
    expect(facts.ordinary.result).toBe('page')
    expect(first.seen).toContain(`GET ${ORDINARY}`)
    expect(facts.eth.result, JSON.stringify(facts.eth)).toBe('page')
    expect(verifierNames(first.seen)).toEqual([])
    expect(tunnelsOpened(first.seen)).toEqual([])
  })

  it('answers the name front for a name the verifier serves in every session kind, and the proxy for an ordinary one', () => {
    for (const kind of Object.keys(facts.eth2)) {
      expect(facts.eth2[kind], `${kind} session, .eth`).toBe(front)
      expect(facts.ordinarySessions[kind], `${kind} session, ordinary`).toBe(`PROXY 127.0.0.1:${String(first.port)}`)
    }
  })

  it('answers the name front for the root-dot spelling of a name, which the front refuses: nothing is resolved outside and the computer\'s proxy is never asked', () => {
    for (const kind of Object.keys(facts.rootDot)) expect(facts.rootDot[kind], `${kind} session, .eth with the root dot`).toBe(front)
    expect(facts.rootDotFetch).toContain('ERR_TUNNEL_CONNECTION_FAILED')
    expect(facts.rootDotRefusals.filter((line) => line.includes('would have carried it'))).toEqual([])
    expect(facts.rootDotLog.requests, 'the net log saw the request').toBeGreaterThan(0)
    expect(facts.rootDotLog.lookups, 'host-resolution events for the name').toEqual([])
    expect(facts.rootDotLog.tunnelled.length, 'a tunnel was asked for the name: the front, which refuses it, since the computer\'s proxy hears nothing below').toBeGreaterThan(0)
    expect(verifierNames(first.seen)).toEqual([])
  })

  it('keeps the system\'s own exceptions', () => {
    for (const kind of Object.keys(facts.exempt)) expect(facts.exempt[kind], `${kind} session, an excepted name`).toBe('DIRECT')
  })

  it.skipIf(computer.source !== 'windows')('keeps <local>: a name without a dot is not sent to the proxy', () => {
    for (const kind of Object.keys(facts.local)) expect(facts.local[kind], `${kind} session, a name without a dot`).toBe('DIRECT')
  })

  it('reaches the verifier for the shell\'s own fetch of a .eth name, and refuses nothing for the proxy\'s sake', () => {
    expect(facts.fromMain).toBe('status 200')
    expect(facts.refusals.filter((line) => !line.includes('plain request'))).toEqual([])
  })

  it('tells the report that the settings are copied, without the proxy\'s address or an exception', () => {
    expect(reported.fact).toEqual({ source: computer.source, mode: 'manual', state: 'mirrored', reason: 'copied' })
    expect(reported.text).not.toContain(String(first.port))
    expect(reported.text).not.toContain('lan.test')
    expect(reported.lines).toEqual([`[route] system proxy: copied (${computer.source}, manual, copied)`])
  })

  it('follows a proxy moved to another address: the new proxy is asked for the ordinary site and the .eth name still opens', async () => {
    desktop.write(second.port)
    await waitForCopy(running.app, second.port)
    const ordinary = await visitReporting(running.app, running.chrome, ORDINARY, 'ordinary via the second proxy')
    const eth = await visitReporting(running.app, running.chrome, 'https://fixture.eth/', 'verified fixture')
    expect(ordinary.result).toBe('page')
    expect(second.seen).toContain(`GET ${ORDINARY}`)
    expect(eth.result, JSON.stringify(eth)).toBe('page')
    expect(verifierNames(first.seen)).toEqual([])
    expect(verifierNames(second.seen)).toEqual([])
  }, SETUP_TIMEOUT_MS)

  it('follows a proxy turned off: nothing is sent to a proxy and the .eth name still opens', async () => {
    desktop.off()
    await waitForAnswer(running.app, 'https://ordinary.test/', /^DIRECT$/)
    const ordinary = await visitReporting(running.app, running.chrome, ORDINARY, 'ordinary via the second proxy', 8_000)
    const eth = await visitReporting(running.app, running.chrome, 'https://fixture.eth/', 'verified fixture')
    expect(ordinary.result, 'the ordinary site no longer comes from a proxy').not.toBe('page')
    expect(eth.result, JSON.stringify(eth)).toBe('page')
  }, SETUP_TIMEOUT_MS)

  it('follows a proxy turned on again, and the proxy is still never asked about a name the verifier serves', async () => {
    desktop.write(first.port)
    await waitForCopy(running.app, first.port)
    const ordinary = await visitReporting(running.app, running.chrome, ORDINARY, 'ordinary via the first proxy')
    const eth = await visitReporting(running.app, running.chrome, 'https://fixture.eth/', 'verified fixture')
    expect(ordinary.result).toBe('page')
    expect(eth.result, JSON.stringify(eth)).toBe('page')
    expect(verifierNames(first.seen)).toEqual([])
  }, SETUP_TIMEOUT_MS)
})

describe.skipIf(!LINUX)('a computer whose GNOME settings carry a manual proxy that Orivon cannot read', () => {
  let proxy: LoggingProxy
  let running: Running
  let facts: { eth: Awaited<ReturnType<typeof visitReporting>>, sessions: Record<string, string> }
  let reported: Awaited<ReturnType<typeof reportedMirror>>

  beforeAll(async () => {
    proxy = await startLoggingProxy({ content: rig.gateway })
    proxy.serve('plain.eth', 'served by the proxy as plain.eth')
    // Chromium reads the settings in process; the program Orivon asks for them is not found.
    running = await launchShell({ ...desktopProxy(proxy.port).env, PATH: join(scratch, 'no-programs') })
    const { app, chrome } = running
    const eth = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
    facts = { eth, sessions: await resolved(app, 'https://fixture.eth/') }
    reported = await reportedMirror(app, chrome)
    report('GNOME proxy, settings unreadable', { ...facts, mirror: reported.fact, lines: reported.lines, refusals: refusalLines(app) })
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await proxy.close()
  })

  it('opens a .eth name through the bridge, which every session answers for it, and the proxy is never asked', () => {
    expect(facts.eth, JSON.stringify(facts.eth)).toMatchObject({ result: 'page' })
    expect(verifierNames(proxy.seen)).toEqual([])
    for (const kind of Object.keys(facts.sessions)) expect(facts.sessions[kind], `${kind} session, .eth`).toMatch(/^PROXY 127\.0\.0\.1:\d+$/)
    expect(new Set(Object.values(facts.sessions)).size).toBe(1)
    expect(Object.values(facts.sessions)[0]).not.toBe(`PROXY 127.0.0.1:${String(proxy.port)}`)
  })

  it('tells the report that the bridge carries the settings, and why', () => {
    expect(reported.fact).toEqual({ source: 'gnome', mode: 'unreadable', state: 'bridged', reason: 'unreadable' })
    expect(reported.lines).toEqual(['[route] system proxy: carried by the bridge (gnome, unreadable, unreadable)'])
  })
})

describe.skipIf(!WINDOWS)('a computer whose Windows settings only detect the proxy automatically', () => {
  let restore: () => void = () => {}

  beforeAll(() => { restore = windowsAutoDetect() })
  afterAll(() => { restore() })

  it('composes the script for a detection that finds none, opens a .eth name, and the report says the settings only detect and what Chromium answered', async () => {
    const { app, chrome } = await launchShell({})
    try {
      const eth = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture', 60_000)
      const reported = await reportedMirror(app, chrome)
      report('windows, detection only', { eth, mirror: reported.fact, lines: reported.lines })
      expect(eth.result, JSON.stringify(eth)).toBe('page')
      expect(reported.fact).toMatchObject({ source: 'windows', mode: 'detect', state: 'mirrored', reason: 'copied' })
      expect(['direct', 'unsure'], 'never the answer of a search that found something').toContain(reported.fact?.probe)
      expect(reported.lines.at(-1)).toBe('[route] system proxy: copied (windows, detect, copied)')
    } finally {
      await closeElectronApp(app)
    }
  }, SETUP_TIMEOUT_MS)
})

/** What KDE's exceptions cover: a bare name, which Chromium reads as a suffix, a dotted one, and the bare IPv6 loopback KDE writes by default, which Chromium's reader makes `*::1` of and matches no host with. */
const KDE_EXCEPTIONS = ['localhost', '127.0.0.0/8', 'lan.test', '.corp.test', '::1']
/** The same with an entry for a scheme no script is asked about, which the composed script cannot say, so the bridge carries the setting. */
const KDE_EXCEPTIONS_THE_COMPOSER_REFUSES = [...KDE_EXCEPTIONS, 'gopher://lan.test']

describe.skipIf(!LINUX)('a computer whose KDE settings carry a manual proxy', () => {
  let first: LoggingProxy
  let second: LoggingProxy
  let desktop: ReturnType<typeof kdeProxy>
  let running: Running
  let reported: Awaited<ReturnType<typeof reportedMirror>>
  let facts: { ordinary: Awaited<ReturnType<typeof visitReporting>>, eth: Awaited<ReturnType<typeof visitReporting>>, eth2: Record<string, string>, ordinarySessions: Record<string, string>, suffixed: Record<string, Record<string, string>>, corp: Record<string, string>, fromMain: string, refusals: string[] }

  beforeAll(async () => {
    first = await startLoggingProxy({ content: rig.gateway })
    second = await startLoggingProxy({ content: rig.gateway })
    serveOrdinary(first, 'ordinary via the first proxy')
    serveOrdinary(second, 'ordinary via the second proxy')
    desktop = kdeProxy(mkdtempSync(join(scratch, 'kde-home-')), first.port, KDE_EXCEPTIONS)
    running = await launchShell(desktop.env)
    const { app, chrome } = running
    front = await nameFrontAnswer(app)
    await waitForEverySession(app, 'https://fixture.eth/', exactly(front))
    const ordinary = await visitReporting(app, chrome, ORDINARY, 'ordinary via the first proxy')
    const eth = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
    const fromMain = await app.evaluate(async ({ net }) => { try { const response = await net.fetch('https://fixture.eth/'); return `status ${String(response.status)}` } catch (error) { return String(error) } })
    facts = {
      ordinary,
      eth,
      eth2: await resolved(app, 'https://fixture.eth/'),
      ordinarySessions: await resolved(app, 'https://ordinary.test/'),
      suffixed: { 'a name under the bare entry': await resolved(app, 'http://printer.lan.test/'), 'a name that only ends with it': await resolved(app, 'http://xlan.test/'), 'a name under the dotted entry': await resolved(app, 'http://www.corp.test/') },
      corp: await resolved(app, 'http://corp.test/'),
      fromMain,
      refusals: refusalLines(app)
    }
    reported = await reportedMirror(app, chrome)
    report('manual KDE proxy', { ...facts, mirror: reported.fact, lines: reported.lines, firstSaw: first.seen.filter((line) => !line.includes('gvt1.com')) })
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await first.close()
    await second.close()
  })

  it('serves an ordinary site through the proxy and a .eth name from the verifier, which the proxy is never asked about', () => {
    expect(facts.ordinary.result).toBe('page')
    expect(first.seen).toContain(`GET ${ORDINARY}`)
    expect(facts.eth.result, JSON.stringify(facts.eth)).toBe('page')
    expect(verifierNames(first.seen)).toEqual([])
    expect(tunnelsOpened(first.seen)).toEqual([])
  })

  it('answers the name front for a name the verifier serves in every session kind, and the proxy for an ordinary one', () => {
    expect(reported.detail).toMatchObject({ config: 'composed' })
    for (const kind of Object.keys(facts.eth2)) {
      expect(facts.eth2[kind], `${kind} session, .eth`).toBe(front)
      expect(facts.ordinarySessions[kind], `${kind} session, ordinary`).toBe(`PROXY 127.0.0.1:${String(first.port)}`)
    }
  })

  it('keeps the system\'s own exceptions, each hostname as the suffix match KDE\'s settings make of it', () => {
    for (const [what, answers] of Object.entries(facts.suffixed)) {
      for (const kind of Object.keys(answers)) expect(answers[kind], `${kind} session, ${what}`).toBe('DIRECT')
    }
    for (const kind of Object.keys(facts.corp)) expect(facts.corp[kind], `${kind} session, the dotted entry's own domain`).toBe(`PROXY 127.0.0.1:${String(first.port)}`)
  })

  it('reaches the verifier for the shell\'s own fetch of a .eth name, and refuses nothing for the proxy\'s sake', () => {
    expect(facts.fromMain).toBe('status 200')
    expect(facts.refusals.filter((line) => !line.includes('plain request'))).toEqual([])
  })

  it('tells the report that the settings are copied, without the proxy\'s address or an exception', () => {
    expect(reported.fact).toEqual({ source: 'kde', mode: 'manual', state: 'mirrored', reason: 'copied' })
    expect(reported.text).not.toContain(String(first.port))
    expect(reported.text).not.toContain('lan.test')
    expect(reported.text).not.toContain('corp.test')
    expect(reported.lines).toEqual(['[route] system proxy: copied (kde, manual, copied)'])
  })

  it('follows a proxy moved to another address: the new proxy is asked for the ordinary site and the .eth name still opens', async () => {
    desktop.write(second.port)
    await waitForCopy(running.app, second.port)
    const ordinary = await visitReporting(running.app, running.chrome, ORDINARY, 'ordinary via the second proxy')
    const eth = await visitReporting(running.app, running.chrome, 'https://fixture.eth/', 'verified fixture')
    expect(ordinary.result).toBe('page')
    expect(second.seen).toContain(`GET ${ORDINARY}`)
    expect(eth.result, JSON.stringify(eth)).toBe('page')
    expect(verifierNames(first.seen)).toEqual([])
    expect(verifierNames(second.seen)).toEqual([])
  }, SETUP_TIMEOUT_MS)

  it('follows a proxy turned off: nothing is sent to a proxy and the .eth name still opens', async () => {
    desktop.off()
    await waitForAnswer(running.app, 'https://ordinary.test/', /^DIRECT$/)
    const ordinary = await visitReporting(running.app, running.chrome, ORDINARY, 'ordinary via the second proxy', 8_000)
    const eth = await visitReporting(running.app, running.chrome, 'https://fixture.eth/', 'verified fixture')
    expect(ordinary.result, 'the ordinary site no longer comes from a proxy').not.toBe('page')
    expect(eth.result, JSON.stringify(eth)).toBe('page')
  }, SETUP_TIMEOUT_MS)

  it('follows a proxy turned on again, and the proxy is still never asked about a name the verifier serves', async () => {
    desktop.write(first.port)
    await waitForCopy(running.app, first.port)
    const ordinary = await visitReporting(running.app, running.chrome, ORDINARY, 'ordinary via the first proxy')
    const eth = await visitReporting(running.app, running.chrome, 'https://fixture.eth/', 'verified fixture')
    expect(ordinary.result).toBe('page')
    expect(eth.result, JSON.stringify(eth)).toBe('page')
    expect(verifierNames(first.seen)).toEqual([])
  }, SETUP_TIMEOUT_MS)
})

describe.skipIf(!LINUX)('a computer whose KDE settings reverse the exceptions, which Orivon cannot carry', () => {
  let proxy: LoggingProxy
  let running: Running
  let facts: { eth: Awaited<ReturnType<typeof visitReporting>>, sessions: Record<string, string> }
  let reported: Awaited<ReturnType<typeof reportedMirror>>

  beforeAll(async () => {
    proxy = await startLoggingProxy({ content: rig.gateway })
    // Only the hosts listed use the proxy, and the list names the .eth names.
    running = await launchShell(kdeProxy(mkdtempSync(join(scratch, 'kde-home-')), proxy.port, ['.eth', 'lan.test'], true).env)
    const { app, chrome } = running
    const eth = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
    facts = { eth, sessions: await resolved(app, 'https://fixture.eth/') }
    reported = await reportedMirror(app, chrome)
    report('reversed KDE exceptions', { ...facts, mirror: reported.fact, lines: reported.lines, refusals: refusalLines(app) })
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await proxy.close()
  })

  it('opens a .eth name through the bridge, which every session answers for it, and the proxy is never asked', () => {
    expect(facts.eth, JSON.stringify(facts.eth)).toMatchObject({ result: 'page' })
    expect(verifierNames(proxy.seen)).toEqual([])
    for (const kind of Object.keys(facts.sessions)) expect(facts.sessions[kind], `${kind} session, .eth`).toMatch(/^PROXY 127\.0\.0\.1:\d+$/)
    expect(new Set(Object.values(facts.sessions)).size).toBe(1)
    expect(Object.values(facts.sessions)[0]).not.toBe(`PROXY 127.0.0.1:${String(proxy.port)}`)
  })

  it('tells the report that the bridge carries the settings, and why', () => {
    expect(reported.fact).toEqual({ source: 'kde', mode: 'unsupported', state: 'bridged', reason: 'unsupported' })
    expect(reported.lines).toEqual(['[route] system proxy: carried by the bridge (kde, unsupported, unsupported)'])
  })
})

describe.skipIf(!LINUX)('a computer whose KDE settings carry a manual proxy with an exception the composed script cannot say', () => {
  let proxy: LoggingProxy
  let running: Running
  let facts: { ordinary: Awaited<ReturnType<typeof visitReporting>>, eth: Awaited<ReturnType<typeof visitReporting>>, sessions: Record<string, string> }
  let reported: Awaited<ReturnType<typeof reportedMirror>>

  beforeAll(async () => {
    proxy = await startLoggingProxy({ content: rig.gateway })
    serveOrdinary(proxy, 'ordinary via the proxy')
    running = await launchShell(kdeProxy(mkdtempSync(join(scratch, 'kde-home-')), proxy.port, KDE_EXCEPTIONS_THE_COMPOSER_REFUSES).env)
    const { app, chrome } = running
    const eth = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
    const ordinary = await visitReporting(app, chrome, ORDINARY, 'ordinary via the proxy')
    facts = { ordinary, eth, sessions: await resolved(app, 'https://fixture.eth/') }
    reported = await reportedMirror(app, chrome)
    report('KDE manual proxy the composer refuses', { ...facts, mirror: reported.fact, lines: reported.lines, seen: proxy.seen.filter((line) => !line.includes('gvt1.com')) })
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await proxy.close()
  })

  it('carries the setting by the bridge, which opens a .eth name without asking the proxy and serves an ordinary site through it by name, plain http as a GET', () => {
    expect(facts.eth, JSON.stringify(facts.eth)).toMatchObject({ result: 'page' })
    expect(facts.ordinary.result).toBe('page')
    expect(proxy.seen).toContain(`GET ${ORDINARY}`)
    expect(verifierNames(proxy.seen)).toEqual([])
    for (const kind of Object.keys(facts.sessions)) expect(facts.sessions[kind], `${kind} session, .eth`).toMatch(/^PROXY 127\.0\.0\.1:\d+$/)
    expect(new Set(Object.values(facts.sessions)).size).toBe(1)
    expect(Object.values(facts.sessions)[0]).not.toBe(`PROXY 127.0.0.1:${String(proxy.port)}`)
  })

  it('tells the report that the bridge carries the settings, and why, without the proxy\'s address or an exception', () => {
    expect(reported.fact).toEqual({ source: 'kde', mode: 'manual', state: 'bridged', reason: 'unsupported' })
    expect(reported.lines).toEqual(['[route] system proxy: carried by the bridge (kde, manual, unsupported)'])
    expect(reported.text).not.toContain(String(proxy.port))
    expect(reported.text).not.toContain('lan.test')
    expect(reported.text).not.toContain('gopher')
  })
})

describe.skipIf(!ON_RUNNER)('a computer whose macOS settings carry no proxy', () => {
  it('composes the script for no proxy, loads a .eth name, and the report says there is no proxy', async () => {
    const mac = macosProxy()
    try {
      await mac.off()
      const { app, chrome } = await launchShell({})
      try {
        const eth = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
        const reported = await reportedMirror(app, chrome)
        report('no proxy in macOS', { eth, mirror: reported.fact, lines: reported.lines })
        expect(eth.result, JSON.stringify(eth)).toBe('page')
        expect(reported.fact).toEqual({ source: 'macos', mode: 'none', state: 'mirrored', reason: 'copied' })
        expect(reported.lines).toEqual(['[route] system proxy: copied (macos, none, copied)'])
        for (const [kind, answer] of Object.entries(await resolved(app, 'https://example.com/'))) expect(answer, `${kind} session`).toBe('DIRECT')
      } finally {
        await closeElectronApp(app)
      }
    } finally {
      mac.restore()
    }
  }, SETUP_TIMEOUT_MS)
})

describe.skipIf(!ON_RUNNER)('a computer whose macOS settings carry a manual proxy', () => {
  let first: LoggingProxy
  let second: LoggingProxy
  let mac: MacosProxy
  let running: Running
  let reported: Awaited<ReturnType<typeof reportedMirror>>
  let facts: { ordinary: Awaited<ReturnType<typeof visitReporting>>, eth: Awaited<ReturnType<typeof visitReporting>>, eth2: Record<string, string>, rootDot: Record<string, string>, ordinarySessions: Record<string, string>, listed: Record<string, string>, shipped: Record<string, string>, linkLocal: Record<string, string>, simple: Record<string, string>, fromMain: string, refusals: string[], rootDotFetch: string, rootDotRefusals: string[], rootDotLog: NetLogFacts }

  beforeAll(async () => {
    first = await startLoggingProxy({ content: rig.gateway })
    second = await startLoggingProxy({ content: rig.gateway })
    serveOrdinary(first, 'ordinary via the first proxy')
    serveOrdinary(second, 'ordinary via the second proxy')
    mac = macosProxy()
    await mac.manual(first.port, MACOS_EXCEPTIONS)
    running = await launchShell({})
    const { app, chrome } = running
    front = await nameFrontAnswer(app)
    await waitForEverySession(app, 'https://fixture.eth/', exactly(front))
    const ordinary = await visitReporting(app, chrome, ORDINARY, 'ordinary via the first proxy')
    const eth = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
    const fromMain = await app.evaluate(async ({ net }) => { try { const response = await net.fetch('https://fixture.eth/'); return `status ${String(response.status)}` } catch (error) { return String(error) } })
    const refusals = refusalLines(app)
    // The address bar drops a root dot, so the spelling is asked for by the shell's own fetch, after the refusals above are taken: its refusal is the only one after them.
    const netLogPath = join(scratch, 'mirror-macos-root-dot-net.json')
    await startNetLog(app, netLogPath)
    const rootDotFetch = await app.evaluate(async ({ net }) => { try { const response = await net.fetch('https://fixture.eth./'); return `status ${String(response.status)}` } catch (error) { return String(error) } })
    await stopNetLog(app)
    facts = {
      ordinary,
      eth,
      eth2: await resolved(app, 'https://fixture.eth/'),
      rootDot: await resolved(app, 'https://fixture.eth./'),
      ordinarySessions: await resolved(app, 'https://ordinary.test/'),
      listed: await resolved(app, 'http://printer.lan.test/'),
      shipped: await resolved(app, 'http://printer.local/'),
      linkLocal: await resolved(app, 'http://169.254.169.254/'),
      simple: await resolved(app, 'http://intranet/'),
      fromMain,
      refusals,
      rootDotFetch,
      rootDotRefusals: refusalLines(app).slice(refusals.length),
      rootDotLog: await readNetLog(netLogPath, 'fixture.eth.')
    }
    reported = await reportedMirror(app, chrome)
    report('manual macOS proxy', { ...facts, mirror: reported.fact, lines: reported.lines, firstSaw: first.seen.filter((line) => !line.includes('gvt1.com')) })
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    mac.restore()
    await first.close()
    await second.close()
  })

  it('serves an ordinary site through the proxy and a .eth name from the verifier, which the proxy is never asked about', () => {
    expect(facts.ordinary.result).toBe('page')
    expect(first.seen).toContain(`GET ${ORDINARY}`)
    expect(facts.eth.result, JSON.stringify(facts.eth)).toBe('page')
    // The proxy is the whole computer's, so other programs' tunnels (Apple's services, Safe Browsing) reach it too: only a name the verifier serves matters.
    expect(verifierNames(first.seen)).toEqual([])
  })

  it('answers the name front for a name the verifier serves in every session kind, and the proxy for an ordinary one', () => {
    for (const kind of Object.keys(facts.eth2)) {
      expect(facts.eth2[kind], `${kind} session, .eth`).toBe(front)
      expect(facts.ordinarySessions[kind], `${kind} session, ordinary`).toBe(`PROXY 127.0.0.1:${String(first.port)}`)
    }
  })

  it('answers the name front for the root-dot spelling of a name, which the front refuses: nothing is resolved outside and the computer\'s proxy is never asked', () => {
    for (const kind of Object.keys(facts.rootDot)) expect(facts.rootDot[kind], `${kind} session, .eth with the root dot`).toBe(front)
    expect(facts.rootDotFetch).toContain('ERR_TUNNEL_CONNECTION_FAILED')
    expect(facts.rootDotRefusals.filter((line) => line.includes('would have carried it'))).toEqual([])
    expect(facts.rootDotLog.requests, 'the net log saw the request').toBeGreaterThan(0)
    expect(facts.rootDotLog.lookups, 'host-resolution events for the name').toEqual([])
    expect(facts.rootDotLog.tunnelled.length, 'a tunnel was asked for the name: the front, which refuses it, since the computer\'s proxy hears nothing below').toBeGreaterThan(0)
    expect(verifierNames(first.seen)).toEqual([])
  })

  it('keeps the exceptions macOS ships and the one added, and leaves simple host names to the proxy until they are excluded', () => {
    for (const kind of Object.keys(facts.listed)) {
      expect(facts.listed[kind], `${kind} session, a listed name`).toBe('DIRECT')
      expect(facts.shipped[kind], `${kind} session, a .local name`).toBe('DIRECT')
      expect(facts.linkLocal[kind], `${kind} session, a link-local address`).toBe('DIRECT')
      expect(facts.simple[kind], `${kind} session, a simple host name`).toBe(`PROXY 127.0.0.1:${String(first.port)}`)
    }
  })

  it('reaches the verifier for the shell\'s own fetch of a .eth name, and refuses nothing for the proxy\'s sake', () => {
    expect(facts.fromMain).toBe('status 200')
    expect(facts.refusals.filter((line) => !line.includes('plain request'))).toEqual([])
  })

  it('tells the report that the settings are copied, without the proxy\'s address or an exception', () => {
    expect(reported.fact).toEqual({ source: 'macos', mode: 'manual', state: 'mirrored', reason: 'copied' })
    expect(reported.text).not.toContain(String(first.port))
    expect(reported.text).not.toContain('lan.test')
    expect(reported.lines).toEqual(['[route] system proxy: copied (macos, manual, copied)'])
  })

  it('follows a proxy moved to another address: the new proxy is asked for the ordinary site and the .eth name still opens', async () => {
    await mac.manual(second.port)
    await waitForCopy(running.app, second.port)
    const ordinary = await visitReporting(running.app, running.chrome, ORDINARY, 'ordinary via the second proxy')
    const eth = await visitReporting(running.app, running.chrome, 'https://fixture.eth/', 'verified fixture')
    expect(ordinary.result).toBe('page')
    expect(second.seen).toContain(`GET ${ORDINARY}`)
    expect(eth.result, JSON.stringify(eth)).toBe('page')
    expect(verifierNames(first.seen)).toEqual([])
    expect(verifierNames(second.seen)).toEqual([])
  }, SETUP_TIMEOUT_MS)

  it('follows a proxy turned off: nothing is sent to a proxy and the .eth name still opens', async () => {
    await mac.off()
    await waitForAnswer(running.app, 'https://ordinary.test/', /^DIRECT$/)
    const ordinary = await visitReporting(running.app, running.chrome, ORDINARY, 'ordinary via the second proxy', 8_000)
    const eth = await visitReporting(running.app, running.chrome, 'https://fixture.eth/', 'verified fixture')
    expect(ordinary.result, 'the ordinary site no longer comes from a proxy').not.toBe('page')
    expect(eth.result, JSON.stringify(eth)).toBe('page')
  }, SETUP_TIMEOUT_MS)

  it('follows a proxy turned on again, and the proxy is still never asked about a name the verifier serves', async () => {
    await mac.manual(first.port)
    await waitForCopy(running.app, first.port)
    const ordinary = await visitReporting(running.app, running.chrome, ORDINARY, 'ordinary via the first proxy')
    const eth = await visitReporting(running.app, running.chrome, 'https://fixture.eth/', 'verified fixture')
    expect(ordinary.result).toBe('page')
    expect(eth.result, JSON.stringify(eth)).toBe('page')
    expect(verifierNames(first.seen)).toEqual([])
  }, SETUP_TIMEOUT_MS)

  it('follows "Exclude simple hostnames" ticked and cleared again, which an edit of the settings alone changes', async () => {
    await mac.simpleHostnames(true)
    await waitForAnswer(running.app, 'http://intranet/', /^DIRECT$/, READ_WAIT_MS)
    for (const [kind, answer] of Object.entries(await resolved(running.app, 'http://intranet/'))) expect(answer, `${kind} session, ticked`).toBe('DIRECT')
    await mac.simpleHostnames(false)
    await waitForAnswer(running.app, 'http://intranet/', new RegExp(`^PROXY 127\\.0\\.0\\.1:${String(first.port)}$`), READ_WAIT_MS)
    for (const [kind, answer] of Object.entries(await resolved(running.app, 'http://intranet/'))) expect(answer, `${kind} session, cleared`).toBe(`PROXY 127.0.0.1:${String(first.port)}`)
    await waitForCopy(running.app, first.port)
  }, SETUP_TIMEOUT_MS)

  it('follows a SOCKS proxy as the SOCKS5 server macOS makes it, and still opens a .eth name', async () => {
    await mac.socks(second.port)
    const answer = await waitForAnswer(running.app, 'https://ordinary.test/', new RegExp(`^SOCKS5 127\\.0\\.0\\.1:${String(second.port)}$`))
    await waitForAnswer(running.app, 'https://fixture.eth/', exactly(front))
    for (const [kind, one] of Object.entries(await resolved(running.app, 'https://ordinary.test/'))) expect(one, `${kind} session, ordinary`).toBe(answer)
    const eth = await visitReporting(running.app, running.chrome, 'https://fixture.eth/', 'verified fixture')
    expect(eth.result, JSON.stringify(eth)).toBe('page')
    expect(verifierNames(second.seen)).toEqual([])
  }, SETUP_TIMEOUT_MS)
})

describe.skipIf(!LINUX)('a computer with no desktop setting and no proxy variable', () => {
  it('has no proxy: the script is composed over DIRECT, a .eth name loads, and the report says so', async () => {
    const { app, chrome } = await launchShell({})
    try {
      const eth = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
      const reported = await reportedMirror(app, chrome)
      report('no proxy variable', { eth, mirror: reported.fact, lines: reported.lines })
      expect(eth.result, JSON.stringify(eth)).toBe('page')
      expect(reported.fact).toEqual({ source: 'environment', mode: 'none', state: 'mirrored', reason: 'copied' })
      expect(reported.lines).toEqual(['[route] system proxy: copied (environment, none, copied)'])
      for (const [kind, answer] of Object.entries(await resolved(app, 'https://example.com/'))) expect(answer, `${kind} session`).toBe('DIRECT')
    } finally {
      await closeElectronApp(app)
    }
  }, SETUP_TIMEOUT_MS)
})
