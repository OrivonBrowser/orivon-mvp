// The Electron wiring of diagnostics: the log capture and the run marker at the start of `boot()`, the crash
// reporter (with uploads off), and the events that say a page or a child process died. What each of them
// decides is in the pure modules and the service beside this file; this file only connects them to the process.
import { randomBytes } from 'node:crypto'
import { release } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { app, crashReporter, ipcMain } from 'electron'
import type { WebContents } from 'electron'
import { devModeEnabled } from '../dev/dev-mode.js'
import { unpackedAppRun } from '../launch/unpacked-app-image.js'
import type { Subsystem } from '../registry.js'
import { BUILD_COMMIT } from './build-commit.js'
import { setCrashLookups, takeEndedOnPurpose } from './crash-lookup.js'
import { channelOf } from './diagnostics-facts.js'
import type { Channel } from './diagnostics-facts.js'
import { DiagnosticsService } from './diagnostics-service.js'
import { captureConsole } from './log-ring.js'
import { NO_STALLS, StallMonitor, STALL_TICK_MS } from './main-stalls.js'
import type { StallCounts } from './main-stalls.js'
import { registerPromptApiIpc } from './prompt-api-ipc.js'
import { setProblemNoter } from './problem-hook.js'
import { switchNames } from './run-facts.js'
import type { RunFacts } from './run-facts.js'
import { childGoneLine, childProcessName, isOrdinaryEnd, pageEnd, rendererEnd } from './shell-console.js'
import { attachShellPageLog } from './shell-page-log.js'
import { exposeWindowSystemEnd } from './window-end-test-seam.js'
import { isNetworkServiceEnd } from '../sessions/network-service-restart.js'
import { isIntegrationHost } from '../integration-host/host-view.js'
import { quitHeld } from '../shell/closing/quit-gate.js'

let service: DiagnosticsService | undefined
let classify: (contents: WebContents) => { internalPage: string | undefined, isTab: boolean } = () => ({ internalPage: undefined, isTab: true })
let quitting = false
let stalls: StallMonitor | undefined

/** The one service of this process, once `startDiagnostics` has run. */
export function diagnostics (): DiagnosticsService | undefined {
  return service
}

/** What the shell knows of a page, so a report can name the process that died; set once the shell's windows exist. */
export function setPageClassifier (classifier: typeof classify): void {
  classify = classifier
}

/** How this copy of Orivon was started and installed. */
export function currentChannel (): Channel {
  return channelOf({ development: devModeEnabled() || (process.env['ELECTRON_RENDERER_URL'] ?? '') !== '', packaged: app.isPackaged, platform: process.platform, appImage: (process.env['APPIMAGE'] ?? '') !== '' || unpackedAppRun(process.execPath) !== undefined })
}

function runFacts (isPrivate: boolean): RunFacts {
  return {
    version: app.getVersion(),
    commit: BUILD_COMMIT,
    channel: currentChannel(),
    platform: process.platform,
    arch: process.arch,
    osRelease: release(),
    electron: process.versions.electron,
    chromium: process.versions.chrome,
    packaged: app.isPackaged,
    isPrivate,
    switches: switchNames(process.env)
  }
}

function devOrigin (): string | undefined {
  const url = process.env['ELECTRON_RENDERER_URL']
  try {
    return url === undefined || url === '' ? undefined : new URL(url).origin
  } catch {
    return undefined
  }
}

/**
 * The first thing `boot()` does: starts the log, finds what the last run left, marks this run as running and
 * listens for deaths. Nothing here may throw into the start of the browser.
 */
export function startDiagnostics (runtime: { readonly dir: string, readonly isPrivate: boolean }): void {
  try {
    const started = new DiagnosticsService({
      dir: join(runtime.dir, 'diagnostics'),
      crashDumpsDir: app.getPath('crashDumps'),
      isPrivate: runtime.isPrivate,
      now: Date.now,
      randomBytes: (count) => randomBytes(count),
      pid: process.pid,
      run: runFacts(runtime.isPrivate)
    })
    service = started
    captureConsole(console, (level, text) => { started.log(level, text) })
    started.begin()
    // The clock that does not move with the wall clock: a computer that sleeps or has its time set must not read as a stall.
    const stallMonitor = new StallMonitor({
      now: () => performance.now(),
      spent: () => {
        const { user, system } = process.threadCpuUsage()
        return { ranMs: (user + system) / 1000, diskReads: process.resourceUsage().majorPageFault }
      },
      log: (line) => { console.warn(line) }
    })
    stalls = stallMonitor
    exposeWindowSystemEnd(noteWindowSystemEnd)
    setInterval(() => { stallMonitor.tick() }, STALL_TICK_MS).unref()
    setCrashLookups({ page: (id) => started.crashOfPage(id)?.id, lastRun: () => started.lastRunCrash()?.id, lastRunReason: () => started.lastRunCrash()?.reason })
    setProblemNoter((problem) => started.noteProblem(problem)?.id)
    registerPromptApiIpc({ ipc: { on: (channel, listener) => { ipcMain.on(channel, (event, raw) => { listener(event, raw) }) } } })

    app.on('before-quit', () => { if (!quitHeld()) quitting = true })
    // An orderly quit removes the marker; app.exit() and a crash do not reach will-quit, which is how the next start knows.
    app.once('will-quit', () => { started.end() })
    process.once('exit', () => { started.flush() })

    app.on('web-contents-created', (_event, contents) => { attachShellPageLog(contents, (level, text) => { started.log(level, text) }, devOrigin) })
    app.on('render-process-gone', (_event, contents, details) => {
      const destroyed = contents.isDestroyed()
      const integrationHost = isIntegrationHost(contents)
      const end = rendererEnd({ reason: details.reason, quitting, destroyed, endedOnPurpose: !isOrdinaryEnd('renderer', details.reason, quitting) && !destroyed && takeEndedOnPurpose(contents.id), integrationHost })
      if (end === 'host-end') started.noteHostEnd()
      if (end !== 'record') return
      const url = contents.getURL()
      const told = pageEnd({ ...classify(contents), integrationHost, url, devOrigin: devOrigin() }, details.reason, details.exitCode, runtime.isPrivate)
      // Written before the record, which flushes the file: the line is on disk with it.
      console.error(told.line)
      started.record({
        kind: 'renderer',
        process: told.name,
        reason: details.reason,
        exitCode: details.exitCode,
        message: `The page process ended: ${details.reason}.`,
        stack: '',
        ...(told.page === undefined ? {} : { page: told.page }),
        webContentsId: contents.id
      })
    })
    app.on('child-process-gone', (_event, details) => {
      if (isOrdinaryEnd(isNetworkServiceEnd(details) ? 'network-service' : 'child', details.reason, quitting)) return
      const name = childProcessName({ type: details.type, serviceName: details.serviceName, name: details.name })
      console.error(childGoneLine({ type: details.type, serviceName: details.serviceName, name: details.name, reason: details.reason, exitCode: details.exitCode }))
      started.record({ kind: 'child-process', process: name, reason: details.reason, exitCode: details.exitCode, message: `The ${name} process ended: ${details.reason}.`, stack: '' })
    })
  } catch (error) {
    console.error('[orivon] diagnostics could not start:', error)
  }
}

/** How often the main process stopped answering in this run: counts and the longest, for a report. */
export function mainStalls (): StallCounts {
  return stalls?.counts() ?? NO_STALLS
}

/**
 * For the shell window's `closed` handler when `close` never ran: the window system ended it, so the display
 * connection is gone and the process is ending. The next start words that run as `display-lost`, not as a crash.
 * Does nothing in an orderly quit or after a fatal error, which have their own accounts. Never throws.
 */
export function noteWindowSystemEnd (): void {
  try {
    if (!quitting) service?.windowSystemEnded(mainStalls())
  } catch {
    // The process is already ending; this note must not become a second failure.
  }
}

/** Called from `start.ts`'s fatal-error handler, on the way out of the process. Never throws. */
export function recordFatal (reason: string, error: unknown): void {
  try {
    service?.recordFatal(reason, error)
  } catch {
    // The process is already ending; a failed record must not hide the error that did it.
  }
}

/**
 * Native crash dumps are collected on this computer and never sent by the crash reporter: a dump leaves only
 * when the person ticks the box on a report. Crashpad must be started before the app is ready.
 */
export const diagnosticsSubsystem: Subsystem = {
  name: 'diagnostics',
  beforeReady: () => {
    crashReporter.start({ productName: 'Orivon', uploadToServer: false })
  }
}
