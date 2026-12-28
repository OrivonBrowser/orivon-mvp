// Behind a proxy script Orivon does not copy, a name the verifier serves is never put to the script. Chromium runs the system's
// script with the host of every request, and a script that resolves what it is shown (`dnsResolve`) hands the name to a DNS
// server, whatever it then answers. This script says each host it is run with (`alert`, which the net log records), resolves
// `<host>.leak.test` and answers a different proxy at every question, so no copy of it ever agrees with Chromium's own session and
// the bridge carries the setting. The proof is the script's own log, which the net log records: the script says every
// host it is run with, so with the sessions sent to the bridge, which asks the script about ordinary hosts and never about the name, no line names
// it, while the control (an ordinary site) shows the script saying the host it was run with. The net log does not record a script's
// `dnsResolve`, so a count of lookups of `<host>.leak.test` would prove nothing and none is made; the net log holds a request for the name that
// resolved to the bridge's own address and nothing else, and no host-resolution event for it. One case turns the script on while the browser runs: the
// mirror notices, and from then on the name opens through the bridge and is never shown to the script. Run on GNOME's settings, Windows' `AutoConfigURL` and macOS's
// automatic proxy configuration; the macOS cases change the runner's own network settings, so they run only on GitHub's runner
// (`node scripts/ci/cross-os.mjs --systems windows,macos --specs test/web3/e2e-eth-system-proxy-script-never-asked.test.ts`).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-eth-system-proxy-script-never-asked.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startRig } from './app-update-support.js'
import type { Rig } from './app-update-support.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { bridgePort, CANCELLED, contentThrough, gnomeProxy, gnomeScriptProxy, launchShellOn, macosProxy, ORDINARY, PLAIN_SHEET, refusalLines, report, reportedMirror, startLoggingProxy, startScriptServer, verifierNames, visitReporting, windowsScriptProxy } from './system-proxy-support.js'
import type { LoggingProxy, Running, ScriptServer } from './system-proxy-support.js'
import { readConnectedAddresses, readNetLog, readPacAlerts, startNetLog, stopNetLog } from './root-dot-support.js'
import type { NetLogFacts } from './root-dot-support.js'

const SITE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>verified fixture</title><body>verified</body>' }
const LINUX = process.platform === 'linux'
const WINDOWS = process.platform === 'win32'
const MACOS = process.platform === 'darwin'
/** The macOS cases write the computer's network settings, so they run only on a runner that is thrown away. */
const ON_RUNNER = MACOS && process.env['GITHUB_ACTIONS'] === 'true'
const SETUP_TIMEOUT_MS = 240_000

/**
 * Says which host it is run with, resolves `<host>.leak.test` for it, and sends it to a proxy no question repeats: no copy of it can agree with Chromium's own session. The servers a site's
 * files are read from go to `carrier`, the one proxy there is, so that a name can open at all.
 */
const leakingScript = (carrier: number): string => `function FindProxyForURL(url, host) { alert("asked " + host); dnsResolve(host + ".leak.test"); ${contentThrough(carrier)} return "PROXY 127.0.0.1:" + String(20000 + Math.floor(Math.random() * 40000)) }`

let scratch = ''
let rig: Rig
let carrier: LoggingProxy

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'orivon-system-script-never-asked-'))
  rig = await startRig({ site: SITE }, {})
  carrier = await startLoggingProxy({ content: rig.gateway })
})

afterAll(async () => {
  await carrier.close()
  await rig.close()
  rmSync(scratch, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A computer's script setting as the settings window would put it, in whatever form the computer keeps it. */
interface ScriptSettings {
  readonly env: Record<string, string>
  readonly restore: () => void
}

const COMPUTERS: ReadonlyArray<{ readonly name: string, readonly source: string, readonly applies: boolean, readonly set: (url: string) => Promise<ScriptSettings> }> = [
  { name: 'GNOME settings', source: 'gnome', applies: LINUX, set: async (url) => ({ env: gnomeScriptProxy(mkdtempSync(join(scratch, 'desktop-')), url).env, restore: () => {} }) },
  { name: 'Windows settings, with AutoConfigURL,', source: 'windows', applies: WINDOWS, set: async (url) => ({ env: {}, restore: windowsScriptProxy(url).restore }) },
  {
    name: 'macOS settings, with automatic proxy configuration,',
    source: 'macos',
    applies: ON_RUNNER,
    set: async (url) => {
      const proxy = macosProxy()
      await proxy.script(url)
      return { env: {}, restore: proxy.restore }
    }
  }
]

/** What the net log holds for the name asked for, the hosts the script was run with, and every address Chromium's sockets tried. */
interface Logged { readonly name: NetLogFacts, readonly alerts: string[], readonly connected: string[] }

/** Every request for the name was put to the bridge and to nothing else: each tunnel for it names the name, and each proxy list it resolved to is the bridge alone, with no second road behind it. */
function expectOnlyTheBridge (name: NetLogFacts, bridge: string): void {
  expect(name.tunnelled.length).toBeGreaterThan(0)
  for (const line of name.tunnelled) expect(line).toContain('fixture.eth:443')
  for (const resolvedTo of name.proxies) {
    expect(resolvedTo).toContain(`PROXY ${bridge}`)
    expect(resolvedTo).not.toMatch(/;|DIRECT|SOCKS|HTTPS /)
  }
}

for (const computer of COMPUTERS) describe.skipIf(!computer.applies)(`a computer whose ${computer.name} name a proxy script that answers differently at every question`, () => {
  let scripts: ScriptServer
  let desktop: ScriptSettings
  let running: Running
  let reported: Awaited<ReturnType<typeof reportedMirror>>
  let bridge = ''
  let facts: { eth: Awaited<ReturnType<typeof visitReporting>>, plain: Awaited<ReturnType<typeof visitReporting>>, control: Awaited<ReturnType<typeof visitReporting>>, fromMain: string, refusals: string[], logged: Logged }

  beforeAll(async () => {
    scripts = await startScriptServer()
    scripts.serve(leakingScript(carrier.port))
    desktop = await computer.set(scripts.url)
    running = await launchShellOn(rig, desktop.env)
    const { app, chrome } = running
    const settled = await waitFor(() => mainOutput(app).includes(`(${computer.source}, script, disagrees)`), 90_000)
    if (!settled) throw new Error('the mirror never said the bridge carries the script')
    bridge = `127.0.0.1:${String(await bridgePort(app))}`
    const logPath = join(scratch, `net-${computer.source}.json`)
    await startNetLog(app, logPath)
    // The control first: an ordinary site makes the script run with its host, and the script says so, which shows the log sees what the script does.
    const control = await visitReporting(app, chrome, ORDINARY, 'never loads', 8_000)
    const eth = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
    // A title the page would never have: the tab still shows the name's own page, and a title that matched it would be read as the plain request having loaded.
    const plain = await visitReporting(app, chrome, 'http://fixture.eth/', 'plain page shown')
    const fromMain = await app.evaluate(async ({ net }) => { try { const response = await net.fetch('https://fixture.eth/'); return `status ${String(response.status)}` } catch (error) { return String(error) } })
    await stopNetLog(app)
    facts = {
      eth,
      plain,
      control,
      fromMain,
      refusals: refusalLines(app),
      logged: { name: await readNetLog(logPath, 'fixture.eth'), alerts: await readPacAlerts(logPath), connected: await readConnectedAddresses(logPath) }
    }
    reported = await reportedMirror(app, chrome)
    report(`script never asked, ${computer.name}`, { ...facts, mirror: reported.fact })
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await scripts.close()
    desktop.restore()
  })

  it('is carried by the bridge, which the report says', () => {
    expect(reported.fact).toEqual({ source: computer.source, mode: 'script', state: 'bridged', reason: 'disagrees' })
  })

  it('shows in the net log the host the script was run with for an ordinary site, so a name put to it would show too', () => {
    expect(facts.logged.alerts.join('\n'), JSON.stringify(facts.control)).toContain('asked ordinary.test')
  })

  it('opens the name through the bridge, without asking the script', () => {
    expect(facts.eth, JSON.stringify(facts.eth)).toMatchObject({ result: 'page' })
    expect(facts.refusals.join('\n')).not.toContain('may run a script')
  })

  it('records no word of the script naming it and no host-resolution event for it, and every proxy list resolved for it is the bridge', () => {
    expect(facts.logged.name.lookups).toEqual([])
    expect(facts.logged.name.requests).toBeGreaterThan(0)
    expect(facts.logged.name.proxies.length).toBeGreaterThan(0)
    expectOnlyTheBridge(facts.logged.name, bridge)
    expect(facts.logged.connected, 'the bridge was dialled').toContain(bridge)
    expect(facts.logged.alerts.filter((said) => said.includes('fixture.eth'))).toEqual([])
    expect(verifierNames(carrier.seen), 'and the proxy was not asked for it').toEqual([])
  })

  it('carries the shell\'s own fetch of the name, and a plain request for it says it opens only over https', () => {
    expect(facts.fromMain).toBe('status 200')
    expect(facts.plain).toMatchObject({ result: 'error', error: CANCELLED, sheet: PLAIN_SHEET })
  })
})

/** A script turned on while the browser runs: until the mirror reads the settings the name may be put to Chromium's session, which is why the visit waits for the mirror's word. */
describe.skipIf(!LINUX)('a computer whose proxy script is turned on while the browser runs', () => {
  let scripts: ScriptServer
  let running: Running
  let bridge = ''
  let facts: { before: Awaited<ReturnType<typeof visitReporting>>, control: Awaited<ReturnType<typeof visitReporting>>, after: Awaited<ReturnType<typeof visitReporting>>, refusals: string[], alerts: string[], logged: NetLogFacts, connected: string[] }

  beforeAll(async () => {
    scripts = await startScriptServer()
    scripts.serve(leakingScript(carrier.port))
    const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), 1)
    desktop.off()
    running = await launchShellOn(rig, desktop.env)
    const { app, chrome } = running
    const before = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
    desktop.script(scripts.url)
    const settled = await waitFor(() => mainOutput(app).includes('carried by the bridge (gnome, script, disagrees)'), 90_000)
    if (!settled) throw new Error('the mirror never said the bridge carries the script')
    bridge = `127.0.0.1:${String(await bridgePort(app))}`
    const logPath = join(scratch, 'net-turned-on.json')
    await startNetLog(app, logPath)
    const control = await visitReporting(app, chrome, ORDINARY, 'never loads', 8_000)
    const after = await visitReporting(app, chrome, 'https://fixture.eth/', 'verified fixture')
    await stopNetLog(app)
    facts = { before, control, after, refusals: refusalLines(app), alerts: await readPacAlerts(logPath), logged: await readNetLog(logPath, 'fixture.eth'), connected: await readConnectedAddresses(logPath) }
    report('script never asked, turned on while running', facts)
  }, SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await closeElectronApp(running.app)
    await scripts.close()
  })

  it('opened the name while there was no script, and shows the script the ordinary site once there is one', () => {
    expect(facts.before.result, JSON.stringify(facts.before)).toBe('page')
    expect(facts.alerts.join('\n'), JSON.stringify(facts.control)).toContain('asked ordinary.test')
  })

  it('opens the name through the bridge from then on, without the script being run with it', () => {
    expect(facts.after, JSON.stringify(facts.after)).toMatchObject({ result: 'page' })
    expect(facts.refusals.join('\n')).not.toContain('may run a script')
    expect(facts.alerts.filter((said) => said.includes('fixture.eth'))).toEqual([])
    expect(facts.logged.lookups).toEqual([])
    expect(facts.logged.proxies.length).toBeGreaterThan(0)
    expectOnlyTheBridge(facts.logged, bridge)
    expect(facts.connected, 'the bridge was dialled').toContain(bridge)
  })
})
