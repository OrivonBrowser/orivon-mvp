// First, so that the CPU profile a person asks for (ORIVON_STARTUP_PROFILE) begins before the imports below are evaluated.
import { stopStartupProfile } from './startup/startup-profile-runner.js'
import { app, dialog } from 'electron'
import { createRequire } from 'node:module'
import { settleCompileCacheLater, startCompileCache } from './launch/compile-cache.js'
import { createFatalExit } from './startup/fatal-exit.js'
import { loadShippedCode } from './launch/shipped-code.js'
import { startLaunch } from './launch/start-launch.js'
import { updateAtStart } from './self-update/install/at-start.js'
import { sayCannotWrite } from './launch/unwritable-profile.js'
import { markStartup, noteStartupCompiled, onStartupLine } from './startup/startup-marks-runner.js'

// The process entry. It reads nothing but the launch code, so a second start of a profile that is already open asks
// for the single-instance lock and exits before the rest of the browser (index.ts, most of this build) is loaded:
// loading it is about half of what such a start costs. Imports here stay within electron, node:module,
// launch/start-launch.js, self-update/install/at-start.js, launch/unwritable-profile.js, launch/compile-cache.js, launch/shipped-code.js, the fatal exit, the start-up marks and the
// start-up profile, which load nothing unless asked (tests/start.test.ts holds that).

// The browser's crash recorder, handed over once index.js is loaded; an error before that has no record. What it returns is what the browser stops before the process ends.
let onFatal: ((kind: string, error: unknown) => Promise<void> | void) | undefined

const endProcess = createFatalExit({ exit: () => { app.exit(1) }, later: (run, ms) => { setTimeout(run, ms) } })

// An uncaught main-process error is logged and the process exits. Electron's default is a modal error dialog, which
// keeps its process alive until someone clicks it: on an unattended run, a window left on the screen and a process
// tree that never exits. Registered above every other statement, because a throw before this line still gets the
// dialog. Nothing is hidden: the error is printed in full, and the non-zero exit is what a test runner reads.
let ending = false
function exitOnUncaught (kind: string, error: unknown): void {
  console.error(`[orivon] ${kind} in the main process:`, error)
  // The first error is the one that is recorded and the one the exit waits on; what follows it while the process ends is only printed.
  if (ending) return
  ending = true
  // The crash record the next start offers a report for, and the integration hosts stopped: an exit that leaves them running can end in a segmentation fault (startup/fatal-exit.ts).
  let stopping: Promise<void> | void = undefined
  try { stopping = onFatal?.(kind, error) } catch { /* the exit below must happen whatever this does */ }
  endProcess(stopping)
}

process.on('uncaughtException', (error) => { exitOnUncaught('uncaught exception', error) })
process.on('unhandledRejection', (reason) => { exitOnUncaught('unhandled promise rejection', reason) })

// A profile asked for ends with the start-up line; with none asked for this does nothing.
onStartupLine(() => { stopStartupProfile('the start-up line printed') })

markStartup('entry')

// Which browser this process is, before anything reads a byte of data: another profile or a private session
// has a directory of its own, and a second start of a profile already open hands over and stops here.
const runtime = startLaunch(app, process.argv, undefined, undefined, undefined, sayCannotWrite(app, dialog))
// An update left ready by a run that ended without installing it is installed before the browser is loaded.
if (runtime !== null && !updateAtStart(app, runtime, process.argv)) {
  markStartup('launched')
  // Loaded at this point, not by an import at the top: the bundle's static imports would all be evaluated first.
  const fromHere = createRequire(import.meta.url)
  const bundle = fromHere.resolve('./index.js')
  // A package ships the bundle's compiled form. Every other build keeps it in Node's compile cache, and only a start
  // that goes on gets one: the one that handed over to a running profile above never compiles the bundle.
  const shipped = loadShippedCode(bundle)
  const compiledCache = shipped === undefined ? startCompileCache(runtime.launch.home, app.getAppPath()) : undefined
  noteStartupCompiled(shipped !== undefined ? 'shipped' : compiledCache !== undefined ? 'folder' : 'none')
  const browser = (shipped === undefined ? fromHere(bundle) : shipped.exports) as typeof import('./index.js')
  onFatal = browser.recordFatal
  browser.boot(runtime)
  if (compiledCache !== undefined) settleCompileCacheLater(compiledCache)
}
