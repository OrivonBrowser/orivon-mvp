// Shared launcher for every Electron-driving test or smoke script in this repo.
//
// WHY THIS EXISTS -- read before "simplifying" it away.
//
// This machine has ELECTRON_RUN_AS_NODE=1 set in the ambient environment. That
// variable makes the Electron binary behave as plain Node: no windows, no
// `require('electron')`, and critically NO MessagePortMain. Under that
// variable Electron-driving code does not fail loudly -- it fails in ways
// that look like unrelated bugs, and the whole point of a smoke/e2e run is to
// produce a trustworthy result.
//
// The symptom misleads: a module-format error that has nothing to do with
// module formats. So the variable is stripped here and the launch asserts it
// really is Electron. See
// .claude/skills/orivon-electron/references/headless-launch.md.
import { _electron as electron } from 'playwright'
import { realpathSync, rmSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { attachCollectors, holdEvidence } from './qa-evidence.mjs'
import { CHROME_READY_TIMEOUT_MS, waitForChromeDrawn, waitForChromeReady, waitForChromeView } from './smoke-helpers.mjs'
import { seedDefaultBrowserAskNotDue, seedNoScoreProvider, seedTheme } from './profile-seeds.mjs'
import { defaultRowsOff, largerThanScreenDefault, noFocusDefault, SILENT_AUDIO_ENV, SILENT_AUDIO_SWITCH, visibleDesktopRefusal, withIpfsNodeStandIn, withIpfsTestValue, withWalletTestValue } from './launch-env.mjs'
import { fixtureNodesOf } from './fixture-nodes-env.mjs'
import { answerPacketProviders } from './packet-answers.mjs'
import { canonicalPath, processesUnder, readProcessTable } from './process-table.mjs'
import { stopWatchingWorkersOf, watchWorkersOf } from './resume-workers.mjs'


export { largerThanScreenDefault, noFocusDefault, visibleDesktopRefusal }

/**
 * The minimal shape registerLaunchForTeardown/closeElectron actually call --
 * `process()` and `close()`, nothing else a real `ElectronApplication` has.
 * Named as its own typedef, rather than importing playwright's own type, so
 * a unit test can hand these functions a plain wrapper around an ordinary
 * `node` child process (see ./launch-electron-teardown.test.ts) without
 * needing to fake the entire Playwright surface -- a real
 * `ElectronApplication` still satisfies this structurally, so every real
 * call site is unaffected.
 * @typedef {{ process: () => import('node:child_process').ChildProcess, close: () => Promise<unknown> }} TeardownApp
 */

/** Environment variables that silently change what the binary IS. */
const POISON = ['ELECTRON_RUN_AS_NODE']


/**
 * Ceiling on any single Playwright ACTION (click, fill, press) started
 * through an app launched here.
 *
 * WHY IT IS SET AT ALL. Every action in this repo targets a local Electron
 * window and lands in milliseconds; nothing legitimately waits seconds. But an
 * action whose selector cannot match does not fail — it blocks. A smoke run
 * that blocks produces no JSON result and no failure list, which is precisely
 * the outcome `scripts/qa/smoke.mjs` exists to rule out (its header, and
 * `scripts/README.md`: read the result, not the exit code). Ten seconds is far
 * above any real action here and far below "a human gave up and hit Ctrl-C".
 *
 * DOES NOT COVER `page.evaluate()` -- found 2026-08-28. This context option
 * only applies to Playwright's own action methods; `evaluate()` has no
 * timeout in this Playwright version regardless of this setting (confirmed
 * against the installed source: it passes `kNoTimeout` internally). Every
 * call site in this repo goes through `test/support/smoke-helpers.mjs`'s
 * `evaluateRetrying()`, which races the evaluate against its own deadline
 * explicitly for exactly this reason -- do not assume this constant covers
 * it.
 */
export const DEFAULT_ACTION_TIMEOUT_MS = 10_000

/**
 * Ceiling on the graceful half of closeElectron()'s teardown race, below.
 * `_electron`'s own `app.close()` is documented (e2e-helpers.ts's
 * closeElectronApp) to hang indefinitely while any tab remains open --
 * this is how long to wait for the graceful path before falling back to
 * SIGKILL. The single canonical figure every e2e file's teardown budget
 * accounts for -- do not redeclare this constant locally in a test file.
 */
export const APP_CLOSE_RACE_MS = 8_000

/**
 * Per-launch bookkeeping a caller must not be trusted to remember itself
 * (this file's own header explains why: forgetting one launch's cleanup is
 * exactly the arrangement that leaked 105 MB overnight). Keyed by the
 * ElectronApplication object identity so closeElectron() below can always
 * find what launchElectron() created, with no argument the caller could
 * omit or get wrong.
 */
const USER_DATA_DIRS = new WeakMap()

/** Every profile directory this process has been told about and not yet removed:
 * the only ones launchElectron({ reuseProfile }) will accept. */
const KNOWN_PROFILES = new Set()

/** Profiles kept by closeElectron({ keepProfile }) and not yet taken over by a
 * relaunch. Swept at process exit, so a failed relaunch cannot leak one. */
const KEPT_PROFILES = new Set()
let sweepKeptAtExit = false

/**
 * The root pid of each launch, read once at launch. A test that makes the
 * app quit by itself leaves Playwright's connection torn down, after which
 * `app.process()` throws; closeElectron() must still find the pid to reap
 * the tree and remove the profile directory.
 */
const APP_PIDS = new WeakMap()

/**
 * Each launch's own main-process stdout+stderr, captured in arrival order --
 * see mainOutput() below for why this lives here rather than in each test
 * that wants to read it.
 */
const MAIN_OUTPUT = new WeakMap()

/**
 * Every pid this module has ever been told is part of a launched app's
 * process tree, across every close performed in the calling file --
 * refreshed at close time with a fresh /proc scan (see closeElectron),
 * because most of these pids (Electron's own GPU/zygote/renderer helpers)
 * do not exist yet at launch time to record. assertNoElectronSurvivors()
 * is the self-check a suite runs against exactly this set, once, at the
 * very end of the file.
 */
const SEEN_PIDS = new Set()

/**
 * Registers a launch's teardown state -- called by launchElectron() for a
 * real launch, and directly by a unit test exercising closeElectron()
 * against a fake app with no real launchElectron() call behind it (see
 * ./launch-electron-teardown.test.ts).
 *
 * @param {TeardownApp} app
 * @param {{ userDataDir?: string }} [state]
 */
export function registerLaunchForTeardown (app, { userDataDir } = {}) {
  if (userDataDir !== undefined) {
    USER_DATA_DIRS.set(app, userDataDir)
    KNOWN_PROFILES.add(profileKey(userDataDir))
    KEPT_PROFILES.delete(profileKey(userDataDir))
  }
  const pid = app.process().pid
  if (pid !== undefined) {
    SEEN_PIDS.add(pid)
    APP_PIDS.set(app, pid)
  }
}

/**
 * @param {object} [options]
 * @param {string} [options.appPath] Directory of the app to run. Defaults to
 *   the repo root (the real app); tests may pass a fixture directory.
 * @param {string[]} [options.args] Extra argv for the Electron process.
 * @param {number} [options.defaultTimeoutMs] Ceiling on any single Playwright
 *   action. See DEFAULT_ACTION_TIMEOUT_MS — raise it deliberately or not at all.
 * @param {Record<string, string>} [options.env] Extra/overriding env vars,
 *   applied on top of this process's own env (after POISON is stripped) --
 *   see ORIVON_WINDOW_NO_FOCUS below for the one caller-visible default this
 *   enables.
 * @param {(dir: string) => void | Promise<void>} [options.seedProfile] Called
 *   with the fresh profile directory BEFORE Electron starts, for a test that
 *   needs the app to boot with state already on disk (a bookmarks.json with
 *   icons, say). The directory is still created and removed by this file --
 *   a caller never supplies its own, so the never-touch-the-real-profile
 *   guarantee below is not something a caller can opt out of.
 * @param {boolean} [options.sandbox] Launch with Chromium's own sandbox on
 *   (Playwright's `chromiumSandbox: true`), instead of the `--no-sandbox`
 *   every other launch here gets by default (Playwright's own Linux
 *   default, added on every launch that does not ask for
 *   `chromiumSandbox`). Extension service-worker preloads only run under
 *   the sandbox (docs/open-questions.md A289) -- a test measuring that
 *   passes `sandbox: true`. On a machine with no usable sandbox (no setuid
 *   helper and unprivileged user namespaces disabled), the launch throws
 *   a clear error instead of returning a window-less app or hanging -- see
 *   the sandbox check below, bounded by CHROME_READY_TIMEOUT_MS.
 * @param {string} [options.profileParent] An existing folder the fresh profile is made in, for a spec about the
 *   profile's own path (letters outside ASCII, very long); the system's temporary folder otherwise, which is where
 *   Chromium's own temporary files stay.
 * @param {(app: import('playwright').ElectronApplication) => void} [options.onLaunch] Called with the app as
 *   soon as Playwright has it, before any wait here, for a spec that listens to windows from their first load.
 * @param {boolean} [options.chrome] Default true: before returning, wait until the shell's chrome view is
 *   listed by Playwright and has drawn its first tab (smoke-helpers.mjs's waitForChromeDrawn), and throw naming
 *   what is missing if it is not within CHROME_READY_TIMEOUT_MS; frames are waited for up to
 *   CHROME_FRAMES_WAIT_MS but never fail the launch. The dev server's root counts as the chrome when
 *   ELECTRON_RENDERER_URL is set. A launch whose entry is not the shell (a bare Electron entry
 *   that opens no chrome) passes `chrome: false`.
 * @param {boolean} [options.webReady] Default true: before returning, wait until the app says web pages may load
 *   (src/main/startup/web-ready.ts), so an address opened right after the launch is not held by the gate. A spec of
 *   the gap itself, the browser shown while the gate is shut, passes `false` and waits on `webReady` when it wants it.
 * @param {'light' | 'dark'} [options.scheme] Run the shell in this colour scheme,
 *   the way a real run follows its theme setting. Playwright pins every page it
 *   attaches to `prefers-color-scheme: light` unless the launch passes
 *   `colorScheme: null`, so a launch without this option sees light CSS under
 *   whatever backing colours main chose. With it, the pin is lifted and the
 *   profile's `appearance.theme` is written (merged into a seeded
 *   settings.json), so the first paint and every page agree and the desktop's
 *   own theme cannot leak in.
 * @param {boolean} [options.freshDefaultBrowserAsk] With ORIVON_TEST_DEFAULT_BROWSER set, a profile whose
 *   seed wrote no default-browser ask clock gets one that is not due (seedDefaultBrowserAskNotDue); true
 *   leaves it fresh, for a spec of the first ask itself.
 * @param {boolean} [options.resumeWorkers] Default false: start a second client of the browser that sets the
 *   service workers of a site running (resume-workers.mjs). Under the driver such a worker can stay parked
 *   before it loads its script, and a tab the worker answers then waits on the loading screen for as long as
 *   the browser runs. A spec whose site has a service worker that answers its pages asks for it on every
 *   driven launch it makes; a launch that does not ask starts no second client.
 * @param {string} [options.reuseProfile] A profile directory from an earlier
 *   launch in this process, kept by closeElectron(app, { keepProfile: true }),
 *   for a test that relaunches on the state the first run wrote. Only a
 *   directory this process's launcher made is accepted, so the
 *   never-touch-the-real-profile guarantee below still holds; the next
 *   closeElectron() removes it as usual, and if nothing relaunches on it the
 *   process's exit removes it.
 * @returns {Promise<import('playwright').ElectronApplication>} Launched
 *   against a fresh, unique --user-data-dir -- never this machine's real
 *   `orivon` profile. See the userDataDir comment below.
 */
export async function launchElectron ({
  appPath = '.',
  args = [],
  defaultTimeoutMs = DEFAULT_ACTION_TIMEOUT_MS,
  env: envOverrides = {},
  seedProfile,
  sandbox = false,
  scheme,
  reuseProfile,
  chrome = true,
  webReady = true,
  freshDefaultBrowserAsk = false,
  resumeWorkers = false,
  profileParent,
  onLaunch
} = {}) {
  const env = { ...process.env, ...envOverrides }
  const stripped = []
  for (const key of POISON) {
    if (env[key] !== undefined) {
      delete env[key]
      stripped.push(key)
    }
  }
  if (stripped.length > 0) {
    console.log(`[launch] stripped from env: ${stripped.join(', ')}`)
  }
  const refusal = visibleDesktopRefusal(env)
  if (refusal !== undefined) throw new Error(refusal)

  // Nothing a test plays may reach the owner's real speakers -- see
  // SILENT_AUDIO_ENV/SILENT_AUDIO_SWITCH's own doc in launch-env.mjs. A caller that already
  // set PULSE_SERVER is left alone.
  if (env['PULSE_SERVER'] === undefined) env['PULSE_SERVER'] = SILENT_AUDIO_ENV.PULSE_SERVER
  // In front of the caller's arguments: after a caller's `--` it would be an operand Chromium never reads.
  if (!args.some((a) => a.startsWith('--alsa-output-device'))) args = [SILENT_AUDIO_SWITCH, ...args]

  // Every launch made through this shared file defaults to the no-focus
  // window path (src/main/window.ts) unless a caller explicitly overrides
  // it -- this is what makes `npm run smoke`/`test:e2e` no-focus even for
  // someone who runs them without xvfb-run, on a platform with no virtual
  // display at all (docs/development/setup.md).
  if (env['ORIVON_WINDOW_NO_FOCUS'] === undefined) env['ORIVON_WINDOW_NO_FOCUS'] = noFocusDefault(process.platform, env)
  // On macOS the window may be taller than the screen, as it already can be elsewhere: a runner's display is 768 high, and
  // the 800 the specs ask of `prepareWindow` would be cut to about 737 there. A caller that wants the real cap sets '0'.
  const larger = largerThanScreenDefault(process.platform)
  if (env['ORIVON_TEST_WINDOW_LARGER_THAN_SCREEN'] === undefined && larger !== undefined) env['ORIVON_TEST_WINDOW_LARGER_THAN_SCREEN'] = larger
  // The same for the Ethereum light client: off unless a caller turns it on, so no test run contacts a mainnet RPC or beacon API, and every real `.eth` name fails closed; fixture names
  // still load in a test build. Helios is a package, so its row starts off (`ORIVON_TEST_ROWS_OFF`, with the IPFS node's rows so no real node is asked first: launch-env.mjs `defaultRowsOff`);
  // Gnosis Chain's client, still the browser's own, follows the variable. A spec's stand-in IPFS node answers the IPFS package's node port too (launch-env.mjs `withIpfsNodeStandIn`).
  if (env['ORIVON_TEST_ROWS_OFF'] === undefined) env['ORIVON_TEST_ROWS_OFF'] = defaultRowsOff(env)
  const servers = withIpfsNodeStandIn(env['ORIVON_TEST_INTEGRATION_SERVERS'], env['ORIVON_TEST_IPFS_NODE'])
  if (servers !== undefined) env['ORIVON_TEST_INTEGRATION_SERVERS'] = servers
  // A suite that gives its chain as ORIVON_TEST_ETH_RPC reaches the router's fixture nodes too: the module code each network answers is named in fixture-nodes-env.mjs and nowhere in the core; one that sets ORIVON_TEST_NODE_RPC itself is left alone.
  const nodes = env['ORIVON_TEST_NODE_RPC'] ?? fixtureNodesOf(env)
  if (nodes !== undefined) env['ORIVON_TEST_NODE_RPC'] = nodes
  // And the welcome screen: off unless a test asks for it. Every launch here has a fresh profile, so the default would
  // put it over every page a test drives, and the window count tests wait for would include its view.
  if (env['ORIVON_INTRO'] === undefined) env['ORIVON_INTRO'] = 'off'
  // And the default profile: off unless a spec asks for it, so a launch starts with no bookmarks and no
  // extension, as every spec written before it assumes (src/main/default-profile/).
  if (env['ORIVON_DEFAULT_PROFILE'] === undefined) env['ORIVON_DEFAULT_PROFILE'] = 'off'
  // And telemetry: off unless a spec turns it on, so no run counts, reads this machine's identifier or
  // sends anything. A spec that needs it sets ORIVON_TELEMETRY=on; its state then lives in the profile's
  // own temporary folder (below), never the real ~/.config/orivon-telemetry.
  if (env['ORIVON_TELEMETRY'] === undefined) env['ORIVON_TELEMETRY'] = 'off'
  // And the update check, which is on by default: off here so no run asks GitHub for the latest release.
  if (env['ORIVON_UPDATE_CHECK'] === undefined) env['ORIVON_UPDATE_CHECK'] = 'off'
  // And secure DNS, which is on by default: off here unless a spec names a choice, so no run asks a DNS provider.
  if (env['ORIVON_SECURE_DNS'] === undefined) env['ORIVON_SECURE_DNS'] = 'off'
  // And the first-paint hold: off, because Playwright already makes each page visible with the same focus emulation and
  // a hold that ended would switch it off (src/main/shell/DESIGN.md). Read only by a test build (hidden-paint.ts).
  if (env['ORIVON_TEST_NO_PAINT_HOLD'] === undefined) env['ORIVON_TEST_NO_PAINT_HOLD'] = '1'
  // A spec that turns it on sends to a loopback address of its own, or to this closed port: never the real server.
  if (env['ORIVON_TELEMETRY_URL'] === undefined) env['ORIVON_TELEMETRY_URL'] = 'http://127.0.0.1:9/'
  // And the built-in Account: a run has no OS keyring, so the first start would find none and show its card on every
  // page of Health and in the networks popup. This phrase (the Hardhat default) gives every launch an account in memory
  // instead. A spec of the first start sets the variable to an empty string.
  if (env['ORIVON_TEST_WALLET_MNEMONIC'] === undefined) env['ORIVON_TEST_WALLET_MNEMONIC'] = 'test test test test test test test test test test test junk'
  // The same phrase reaches an installed wallet through the generic seam of every integration host (`orivonIntegration.testValue`, read by package name): no core file names the package. A spec's own values keep their entry; an empty mnemonic hands none. The IPFS package's reader and node page are handed the wait before the node is asked again and the time its answer about being reached takes to count the same way.
  env['ORIVON_TEST_INTEGRATION_VALUES'] = withIpfsTestValue(withWalletTestValue(env['ORIVON_TEST_INTEGRATION_VALUES'], env['ORIVON_TEST_WALLET_MNEMONIC']), env['ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS'], env['ORIVON_TEST_IPFS_SETTLE_MS'], env['ORIVON_TEST_IPFS_STARTS'])

  // BUG (found 2026-09-01, real regression): with no --user-data-dir, Electron
  // defaults to this machine's actual `orivon` profile directory
  // (app.getPath('userData'), ~/.config/orivon on Linux) -- the SAME one a
  // real `npm run dev` writes to. HERMETIC_RESOLVER (scripts/qa/smoke.mjs)
  // blackholes the network, but nothing blackholed disk state: a leftover
  // bookmarks.json from an earlier manual run silently added a second tile
  // to the dashboard's bookmarks grid, which `page.click('#bookmarks-grid
  // .tile')` (a plain CSS selector, not a strict Locator) clicked instead of
  // the fixture the test just starred -- confirmed by reading that file's
  // actual contents on this machine. A fresh, unique directory per launch is
  // what "hermetic by construction" (this file's own header, and
  // smoke.mjs's) already promised for the network; it never covered disk.
  if (reuseProfile !== undefined && !isOwnTempProfile(reuseProfile)) {
    throw new Error(`reuseProfile must be a profile directory this process made and kept, got ${reuseProfile}`)
  }
  const userDataDir = reuseProfile ?? await mkdtemp(join(profileParent ?? tmpdir(), 'orivon-test-'))
  if (env['ORIVON_TELEMETRY_HOME'] === undefined) env['ORIVON_TELEMETRY_HOME'] = join(userDataDir, 'telemetry-home')
  // The importer lists another browser's profile where one exists: a launch looks in a home that holds none, never in
  // the machine's own, so what it shows does not depend on who runs it.
  if (env['ORIVON_TEST_IMPORT_HOME'] === undefined) env['ORIVON_TEST_IMPORT_HOME'] = join(userDataDir, 'no-browsers-home')
  let app
  let stopAnswers
  try {
    // Inside the same try as the launch, so a throwing seed is cleaned up by the same catch rather than leaking the directory.
    if (seedProfile !== undefined) await seedProfile(userDataDir)
    stopAnswers = await answerPacketProviders(env, appPath)
    if (reuseProfile === undefined) await seedNoScoreProvider(userDataDir)
    if (reuseProfile === undefined && env['ORIVON_TEST_DEFAULT_BROWSER'] !== undefined && !freshDefaultBrowserAsk) await seedDefaultBrowserAskNotDue(userDataDir)
    if (scheme !== undefined) await seedTheme(userDataDir, scheme)
    app = await electron.launch({
      // The binary encrypts cookies (scripts/build/install-electron.mjs), so Chromium reads its key at every start; on
      // a desktop's session bus that key is in the person's own keyring, and a locked one asks for it on screen.
      args: [appPath, `--user-data-dir=${userDataDir}`, '--password-store=basic', ...args],
      env,
      // Playwright's own Linux default: unshift --no-sandbox onto the
      // args unless this is set (confirmed against the installed
      // playwright-core's electron launcher). `sandbox: true` callers want
      // the opposite -- Chromium's real namespace sandbox, which is what a
      // 'service-worker' session preload needs to run at all (A289).
      chromiumSandbox: sandbox,
      ...(scheme === undefined ? {} : { colorScheme: null })
    })
  } catch (error) {
    // electron.launch() itself threw -- a missing out/ build, a bad argument, a missing binary. Nothing has been registered for
    // teardown yet, so this is the only place responsible for the directory created above (C-12: found via one leftover
    // /tmp/orivon-test-* whose timestamp matched a launch that had failed).
    if (reuseProfile === undefined) await rmUserDataDir(userDataDir, 'launchElectron')
    await stopAnswers?.()
    if (sandbox) {
      throw new Error(
        'Sandboxed launch (chromiumSandbox: true) failed before a CDP connection was established -- ' +
        'likely no usable Chromium sandbox on this machine (no setuid chrome-sandbox helper, and ' +
        'unprivileged user namespaces disabled).',
        { cause: error }
      )
    }
    throw error
  }

  // Tied to the launch itself, not left for the caller to remember --
  // closeElectron() below is what actually removes userDataDir and kills
  // the process tree, and it can only do that if it knows this launch
  // exists. Registered before the isReal check below so even a launch that
  // turns out not to be real Electron still gets torn down through the
  // same path, instead of the bare `app.close()` this file used to call
  // there (which never removed userDataDir on that path either).
  registerLaunchForTeardown(app, { userDataDir })
  app.once('close', () => { void stopAnswers?.() })
  onLaunch?.(app)

  // The driver holds every new service worker until it tells it to run, and a worker it does not set running keeps the tab it
  // answers on the loading screen. A spec whose site has a service worker that answers its pages asks for a second client of the
  // browser that sets such a worker running (`resumeWorkers`, resume-workers.mjs); a launch that does not ask starts none.
  if (resumeWorkers) await watchWorkersOf(app, userDataDir)

  // Applies to every page this app produces, including tab views created
  // later. Without it a click on a selector that cannot match blocks instead
  // of failing — see DEFAULT_ACTION_TIMEOUT_MS.
  app.context().setDefaultTimeout(defaultTimeoutMs)

  // Forward MAIN-process stdout/stderr, and capture it for mainOutput()
  // below. Without the forwarding half, console output from the main
  // process is swallowed -- Playwright captures the child's streams and
  // does not relay them -- so a run can look silent when the main side is
  // talking. This is the first listener attached to either stream, so a
  // caller reading mainOutput() after launchElectron() resolves cannot lose
  // an early line to a race against attaching its own.
  let capturedOutput = ''
  const captureAndForward = (d) => {
    capturedOutput += d.toString()
    process.stderr.write(`[main] ${d}`)
  }
  app.process().stdout?.on('data', captureAndForward)
  app.process().stderr?.on('data', captureAndForward)
  MAIN_OUTPUT.set(app, () => capturedOutput)
  // Failure evidence (qa-evidence.mjs): recorded from here on, written only
  // if the test that owns this launch fails.
  attachCollectors(app, { mainLog: () => mainOutput(app) })

  // Assert we got Electron, not Node wearing its binary. If this throws, no
  // result from this run may be trusted.
  const isReal = await app.evaluate(async ({ app: electronApp, MessageChannelMain }) => {
    return typeof electronApp?.getVersion === 'function' &&
           typeof MessageChannelMain === 'function'
  })
  if (isReal !== true) {
    await closeElectron(app)
    throw new Error(
      'Launched binary is not a real Electron main process ' +
      '(no app.getVersion or no MessageChannelMain). Refusing to trust this run.'
    )
  }

  // Hooks such as __orivonDevGrant exist once a window does: every afterReady subsystem has run by then. Whether web
  // pages may load yet is another question, answered by the wait at the end of this function.
  await waitForShellWindow(app)

  // waitForShellWindow never throws (its own header) -- a plain sandboxed
  // launch that fails to open a window would otherwise come back here
  // silently, indistinguishable from a slow-but-healthy one, and a caller's
  // very next window-dependent call would hang instead. The first window follows the
  // packages the build carries (about 20 s of a fresh profile's start), so the check waits
  // CHROME_READY_TIMEOUT_MS in all, as the chrome wait below does; a window ends it at once.
  if (sandbox) {
    await waitForShellWindow(app, CHROME_READY_TIMEOUT_MS - SHELL_WINDOW_WAIT_MS)
    const hasWindow = await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length > 0).catch(() => false)
    if (!hasWindow) {
      const output = mainOutput(app)
      await closeElectron(app)
      throw new Error(
        `Sandboxed launch (chromiumSandbox: true) produced no window within ${String(CHROME_READY_TIMEOUT_MS)}ms -- ` +
        'likely no usable Chromium sandbox on this machine (no setuid chrome-sandbox helper, and ' +
        `unprivileged user namespaces disabled). Main process output:\n${output}`
      )
    }
  }

  // A window in main is not a chrome view that listens: Playwright lists the page before its script has run, and
  // an Enter sent that early submits the address form natively and a click waits on frames that have not come.
  // So the launch does not return until the page has drawn its first state (a tab in the strip), and throws
  // naming what is missing if it does not. Frames are another matter: on a loaded runner the first one has taken
  // over ten seconds, and a launch whose GPU context failed may never paint the chrome at all while its script
  // runs fine. A spec that only reads and evaluates does not need them, so they are waited for a while and the
  // launch returns either way; a spec that clicks waits on them itself (waitForChromeReady, e2e-helpers.ts).
  if (chrome) {
    const view = await waitForChromeView(app, CHROME_READY_TIMEOUT_MS, env['ELECTRON_RENDERER_URL'])
    const missing = view === undefined
      ? `no chrome view was listed in app.windows() (windows: ${app.windows().map((w) => w.url()).join(', ') || 'none'})`
      : await waitForChromeDrawn(view) ? undefined : 'the chrome view never drew its first tab'
    if (missing !== undefined) {
      const output = mainOutput(app)
      await closeElectron(app)
      throw new Error(`The shell's chrome view was not ready within ${String(CHROME_READY_TIMEOUT_MS)}ms: ${missing}. Pass chrome: false for a launch that opens none. Main process output:\n${output}`)
    }
    await waitForChromeReady(view, CHROME_FRAMES_WAIT_MS)
  }

  // A spec drives the page right after the launch returns, and an address opened while the gate is shut waits for it
  // (src/main/startup/web-ready.ts), so the launch does not return before web pages may load.
  if (webReady) await waitForWebReady(app)

  return app
}

/** How long launchElectron() waits for web pages to be allowed to load before returning anyway. */
export const WEB_READY_WAIT_MS = 30_000

/**
 * Resolves once the app says web pages may load, when its main process is gone, or after `timeoutMs`, and never
 * throws: a build with no test seam (an entry that is not the shell) has nothing to wait for and answers at once, and a
 * launch that fails to start has nothing to wait on.
 */
async function waitForWebReady (app, timeoutMs = WEB_READY_WAIT_MS) {
  const answer = app.evaluate(() => globalThis.__orivonDevStartup?.webReady).catch(() => undefined)
  let timer
  const expired = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs) })
  await Promise.race([answer, expired])
  clearTimeout(timer)
}

/** How long launchElectron() waits for the chrome view's frames to settle before returning anyway. */
const CHROME_FRAMES_WAIT_MS = 30_000

/** How long launchElectron() waits for the shell window before returning anyway. */
export const SHELL_WINDOW_WAIT_MS = 15_000

/**
 * Resolves once `app` has a window, when its main process is gone, or after
 * `timeoutMs`, and never throws: a launch built to fail at startup opens no
 * window, and its test asserts on that itself. Each poll races the deadline
 * because a startup error box can block the main process.
 */
async function waitForShellWindow (app, timeoutMs = SHELL_WINDOW_WAIT_MS) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const poll = app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length > 0)
      .catch(() => 'gone')
    let timer
    const expired = new Promise((resolve) => { timer = setTimeout(resolve, deadline - Date.now(), 'expired') })
    const state = await Promise.race([poll, expired])
    clearTimeout(timer)
    if (state !== false) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/**
 * Everything `app`'s main process has printed to stdout or stderr since it
 * launched, concatenated in arrival order. See the capture comment inside
 * launchElectron() for why this cannot miss a line printed early (e.g.
 * during window creation, before a caller gets around to reading this).
 *
 * @param {TeardownApp} app
 * @returns {string}
 */
export function mainOutput (app) {
  return MAIN_OUTPUT.get(app)?.() ?? ''
}

/**
 * Every pid in `rootPid`'s own process subtree, `rootPid` itself included --
 * read fresh from the system's process table (./process-table.mjs) rather
 * than trusted from what launchElectron originally spawned, because Electron
 * forks its own GPU/zygote/renderer helper processes well after launch, none
 * of which exist yet at launch time to record.
 *
 * Degrades to `[rootPid]` alone when the table cannot be read at all (an
 * unsupported system, or a fixture path in a test) -- still lets the caller
 * act on the one pid it definitely holds a handle to, rather than throwing.
 *
 * @param {number | undefined} rootPid
 * @param {import('./process-table.mjs').TableOptions} [options]
 * @returns {Promise<number[]>}
 */
export async function collectProcessTree (rootPid, options = {}) {
  if (rootPid === undefined) return []
  const table = await readProcessTable(options)
  return table === undefined ? [rootPid] : processesUnder(table, rootPid)
}

/**
 * SIGKILLs every pid in rootPid's current process tree (collectProcessTree,
 * above). An already-dead pid (ESRCH) is silently fine -- the goal is
 * "nothing survives", not "every individual kill call succeeded".
 *
 * @param {number | undefined} rootPid
 * @param {import('./process-table.mjs').TableOptions & { signal?: NodeJS.Signals }} [options]
 * @returns {Promise<number[]>} The pids this call attempted to kill.
 */
export async function killProcessTree (rootPid, { signal = 'SIGKILL', ...tableOptions } = {}) {
  const pids = await collectProcessTree(rootPid, tableOptions)
  for (const pid of pids) {
    try {
      process.kill(pid, signal)
    } catch {
      // Already gone -- that is the goal, not a failure.
    }
  }
  return pids
}

function isAlive (pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Polls until `pid` is gone or `timeoutMs` passes. Node auto-reaps a child
 * it spawned directly as soon as SIGKILL lands (the 'exit' event firing IS
 * that reap); for the rest of the tree (Electron's own helper processes,
 * never a direct child of THIS process) reaping is whichever process
 * inherits them -- their own parent if still alive, or init/systemd after
 * a reparent -- so this is confirmation the pid is gone, not an action that
 * makes it so.
 *
 * @param {number | undefined} pid
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>} false if `pid` was still alive at the deadline.
 */
export async function waitForPidExit (pid, timeoutMs = 5_000) {
  if (pid === undefined) return true
  const deadline = Date.now() + timeoutMs
  while (isAlive(pid)) {
    if (Date.now() >= deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return true
}

/**
 * The real path of the binary backing a running pid, or undefined if it
 * cannot be read (the process already exited, or the system's process table
 * cannot be read at all).
 *
 * Resolving this, rather than trusting a command-line string, is the whole
 * point: `pgrep -f node_modules/electron/dist/electron` also matches
 * whatever process is doing the matching, because that exact string sits in
 * ITS OWN argv too -- a false positive that costs a session hunting for a
 * leak that was never there.
 *
 * @param {number} pid
 * @param {import('./process-table.mjs').TableOptions} [options]
 * @returns {Promise<string | undefined>}
 */
export async function resolveExePath (pid, options = {}) {
  const exe = (await readProcessTable(options))?.get(pid)?.exe
  return exe === undefined ? undefined : await canonicalPath(exe)
}

let electronBinaryRealPath

async function getElectronBinaryRealPath () {
  if (electronBinaryRealPath === undefined) {
    const { default: electronPath } = await import('electron')
    electronBinaryRealPath = await canonicalPath(electronPath)
  }
  return electronBinaryRealPath
}

/**
 * Which of `pids` are still a real, live Electron process -- decided by
 * the binary each one runs (the system's process table, ./process-table.mjs)
 * compared with THIS install's actual Electron binary (the same one
 * `import('electron')` resolves to), never by matching a command-line
 * string (resolveExePath's own header explains why that trap matters).
 *
 * Returns `[]` without checking anything when the process table cannot be
 * read, logging why: a caller silently guessing would be worse than one
 * told plainly "not checked on this platform".
 *
 * @param {number[]} pids
 * @param {import('./process-table.mjs').TableOptions} [options]
 * @returns {Promise<number[]>}
 */
export async function findLiveElectronPids (pids, options = {}) {
  const table = await readProcessTable(options)
  if (table === undefined) {
    console.error('[survivor-check] the process table cannot be read here -- skipping')
    return []
  }
  const electronPath = await getElectronBinaryRealPath()
  const survivors = []
  for (const pid of pids) {
    const exe = table.get(pid)?.exe
    if (exe !== undefined && (await canonicalPath(exe)) === electronPath) survivors.push(pid)
  }
  return survivors
}

/** Shared by closeElectron's own teardown and launchElectron's failure path
 * (C-12) -- both need "remove this directory, log rather than throw if
 * that fails", tagged with which caller attempted it. */
async function rmUserDataDir (dir, context) {
  await rm(dir, { recursive: true, force: true }).catch((error) => {
    console.error(`[${context}] failed to remove ${dir}:`, error)
  })
}

/**
 * One spelling per profile directory. macOS reaches its temporary folder through a symlink (`/var` is
 * `/private/var`), and Electron reports the resolved path, so a spec handing back `app.getPath('userData')`
 * names the same directory this file made under the other spelling.
 */
function profileKey (dir) {
  try {
    return realpathSync(dir)
  } catch {
    return resolve(dir)
  }
}

/** True only for a profile directory this process made and has not removed. */
function isOwnTempProfile (dir) {
  return KNOWN_PROFILES.has(profileKey(dir))
}

function keepProfileOf (app) {
  const dir = USER_DATA_DIRS.get(app)
  if (dir === undefined) return
  USER_DATA_DIRS.delete(app)
  KEPT_PROFILES.add(profileKey(dir))
  if (!sweepKeptAtExit) {
    sweepKeptAtExit = true
    process.once('exit', () => { for (const kept of KEPT_PROFILES) rmSync(kept, { recursive: true, force: true }) })
  }
}

/**
 * The profile directory `app` was launched on, to hand to a later
 * launchElectron({ reuseProfile }) after closeElectron(app, { keepProfile: true }).
 *
 * @param {TeardownApp} app
 * @returns {string | undefined}
 */
export function profileDirOf (app) {
  return USER_DATA_DIRS.get(app)
}

async function removeUserDataDirFor (app) {
  const dir = USER_DATA_DIRS.get(app)
  if (dir === undefined) return
  USER_DATA_DIRS.delete(app)
  KNOWN_PROFILES.delete(profileKey(dir))
  await rmUserDataDir(dir, 'closeElectron')
}

/**
 * Races `promise` against `ms` -- resolves `true` if `promise` fulfills in
 * time, `false` if it rejects, or if `ms` elapses before it settles either
 * way. Backs both halves of closeElectron's teardown race (`beforeClose`
 * and `app.close()`): neither is trusted to settle on its own, so both get
 * the same bounded treatment rather than one being able to block the other
 * (R6-02 -- before this existed, only `app.close()` had this guarantee, and
 * a hung `beforeClose` could block everything after it, including the
 * SIGKILL fallback and the temp-profile removal). Not cancellable -- a
 * `promise` that never settles is simply left running and ignored past its
 * deadline, which is fine because nothing here ever awaits it again.
 *
 * @param {Promise<unknown>} promise
 * @param {number} ms
 * @returns {Promise<boolean>}
 */
async function settledWithin (promise, ms) {
  return await Promise.race([
    promise.then(() => true, () => false),
    new Promise((resolve) => setTimeout(() => resolve(false), ms))
  ])
}

/**
 * The one teardown path every e2e file shares (docs/development/
 * code-guidelines.md Rule 3 -- this used to be reimplemented, slightly
 * differently, in four separate finally blocks). Always: races
 * `beforeClose` (a caller's own graceful UI steps, e.g. closing tabs before
 * `app.close()` -- see e2e-helpers.ts's closeElectronApp) against `raceMs`,
 * races `app.close()` against `raceMs` too, then UNCONDITIONALLY SIGKILLs
 * whatever is left of the process tree and waits for the root pid to be
 * reaped -- killing an already-dead tree is a harmless no-op (ESRCH,
 * swallowed in killProcessTree), so there is no reason to branch on whether
 * either graceful step already worked. The temp `--user-data-dir` is always
 * removed in a `finally`, so a thrown OR HUNG `beforeClose`, or a hung
 * `app.close()`, still leaves nothing behind on disk.
 *
 * `keepProfile` leaves the profile directory on disk for a relaunch on it
 * (launchElectron's `reuseProfile`); the caller then owns removing it.
 *
 * @param {TeardownApp} app
 * @param {{ raceMs?: number, beforeClose?: (app: TeardownApp) => Promise<void>, keepProfile?: boolean }} [options]
 * @returns {Promise<void>}
 */
export async function closeElectron (app, { raceMs = APP_CLOSE_RACE_MS, beforeClose, keepProfile = false } = {}) {
  const pid = APP_PIDS.get(app) ?? app.process().pid
  try {
    // Before beforeClose, so the evidence shows the state the test ended in.
    await holdEvidence(app, { mainLog: mainOutput(app), alive: pid === undefined || isAlive(pid) })
    if (typeof beforeClose === 'function') {
      const beforeCloseSettled = await settledWithin(
        beforeClose(app).catch((error) => {
          console.error('[closeElectron] beforeClose step threw; tearing down anyway:', error)
        }),
        raceMs
      )
      if (!beforeCloseSettled) {
        console.error(`[closeElectron] beforeClose did not settle within ${raceMs}ms -- tearing down anyway`)
      }
    }
    await stopWatchingWorkersOf(app)
    // Nothing to close when the app already quit on its own.
    const closed = pid !== undefined && !isAlive(pid) ? true : await settledWithin(app.close(), raceMs)
    if (!closed) {
      console.error(`[closeElectron] app.close() did not settle within ${raceMs}ms -- killing the process tree`)
    }
    const treePids = await killProcessTree(pid)
    for (const treePid of treePids) SEEN_PIDS.add(treePid)
    if (!(await waitForPidExit(pid))) {
      console.error(`[closeElectron] pid ${pid} still reported alive after SIGKILL and a 5s wait`)
    }
  } finally {
    if (keepProfile) keepProfileOf(app)
    else await removeUserDataDirFor(app)
  }
}

/**
 * The suite-level self-check: fails loudly if any pid this file has EVER
 * closeElectron()'d is still a live Electron process. Deliberately scoped
 * to the pids THIS FILE spawned, not "is Electron running anywhere on this
 * machine" -- a developer's own desktop can legitimately have unrelated
 * Electron processes open, and a global-count assertion would fail for a
 * reason that has nothing to do with this suite's own hygiene.
 *
 * Call once, in a file-level `afterAll`, after every `it` has torn its own
 * app down.
 *
 * @returns {Promise<number[]>} Any surviving pids -- expect this to be `[]`.
 */
export async function assertNoElectronSurvivors () {
  const pids = [...SEEN_PIDS]
  const survivors = await findLiveElectronPids(pids)
  SEEN_PIDS.clear()
  return survivors
}
