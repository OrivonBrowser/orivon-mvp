// Before the browser is loaded: a start that finds an installer replacing this install steps aside, and one that finds
// an update left ready by a run that ended without installing it installs it. Loaded by the process entry, so it
// imports only what that needs.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MAX_INSTALL_ATTEMPTS } from '../auto-update-types.js'
import { NEW_PRIVATE_WINDOW_FLAG, NEW_WINDOW_FLAG, switchesOf, withoutAddresses } from '../../launch/launch-context.js'
import { launchAddresses, requestFromArgv } from '../../launch/launch-request.js'
import { folderIn, installerRunning, makeFolders, markInUse, othersAlive, readReady, writeOpenAfter } from './folder.js'
import { builtInListCheck } from './list-check.js'
import type { ListCheck } from './list-check.js'
import { machine as realMachine } from './machine.js'
import type { Machine } from './machine.js'
import { isNewer } from './names.js'
import { placeOf } from './place.js'
import type { Facts } from './place.js'
import { clearWaiting, installNow, programOf, reasonNotToInstall, removeSetAside, settleHelperExit, waitingFor } from './waiting.js'
import type { Install } from './waiting.js'

export interface StartApp {
  readonly isPackaged: boolean
  readonly getVersion: () => string
  readonly relaunch: (options: { execPath: string, args: string[] }) => void
  readonly exit: (code: number) => void
  readonly whenReady: () => Promise<unknown>
}

/** What start-up knows about this process (`launch/start-launch.ts`). */
export interface StartRuntime {
  readonly dir: string
  readonly isPrivate: boolean
  readonly addresses?: readonly string[]
  readonly profiles: { readonly registryDir: string }
}

export interface StartDeps {
  readonly facts?: Facts
  readonly check?: ListCheck
  readonly machine?: Machine
  readonly env?: NodeJS.ProcessEnv
  readonly log?: (line: string) => void
  readonly showNotice?: (version: string) => Promise<void>
  readonly wait?: (ms: number) => Promise<void>
}

/** How long the window saying so is on the screen before an installer takes over. */
export const NOTICE_MS = 2500

const showNoticeWindow = async (version: string): Promise<void> => { await (await import('./notice-window.js')).showUpdatingWindow(version) }

/** Whether the person has switched off neither looking for updates nor installing them; a settings file that cannot be read counts as off. */
export function installEnabledIn (profileDir: string): boolean {
  let text: string
  try {
    text = readFileSync(join(profileDir, 'settings.json'), 'utf8')
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
  }
  try {
    const values = (JSON.parse(text) as { values?: Record<string, unknown> }).values
    return values?.['updates.install'] !== false && values?.['updates.check'] !== false
  } catch {
    return false
  }
}

export const runningFacts = (packaged: boolean, env: NodeJS.ProcessEnv = process.env): Facts => ({
  platform: process.platform,
  arch: process.arch,
  packaged,
  store: (process as { windowsStore?: boolean }).windowsStore === true,
  execPath: process.execPath,
  appImage: env['APPIMAGE']
})

/** True when this process is to go no further. Never throws: whatever goes wrong, the browser starts. */
export function updateAtStart (app: StartApp, runtime: StartRuntime, argv: readonly string[], deps: StartDeps = {}): boolean {
  if (!app.isPackaged) return false
  const log = deps.log ?? ((line: string) => { console.log(`[self-update] ${line}`) })
  try {
    const env = deps.env ?? process.env
    const facts = deps.facts ?? runningFacts(app.isPackaged, env)
    if (facts.store) return false
    const machine = deps.machine ?? realMachine
    const folder = folderIn(runtime.profiles.registryDir)
    const place = placeOf(facts, machine.exists)
    const install: Install = {
      folder,
      platform: facts.platform,
      arch: facts.arch,
      execPath: facts.execPath,
      place,
      version: app.getVersion(),
      check: deps.check ?? builtInListCheck,
      machine,
      env,
      relaunch: (execPath, args) => { app.relaunch({ execPath, args: [...args] }) },
      log
    }
    makeFolders(folder)
    const release = markInUse(folder, place.target)
    process.once('exit', release)

    const running = installerRunning(folder, place.target)
    if (running !== null && isNewer(running.version, install.version)) {
      // The installer replacing this program starts Orivon when it finds this, with what this start was asked for.
      const flags = switchesOf(argv).filter((argument) => argument === NEW_WINDOW_FLAG || argument === NEW_PRIVATE_WINDOW_FLAG)
      const addresses = launchAddresses(argv, app.isPackaged)
      writeOpenAfter(folder, facts.platform, [...withoutAddresses(argv.slice(1), app.isPackaged), ...flags, ...addresses], addresses.length > 0)
      app.exit(0)
      return true
    }

    if (othersAlive(folder, place.target)) return false
    // The running program has caught up with what waited.
    const left = readReady(folder)
    if (left !== null && left.target === place.target && !isNewer(left.version, install.version)) clearWaiting(install)
    removeSetAside(install)
    // The helper that was just too busy started this program: trying again now would only stand in the person's way.
    if (settleHelperExit(install)) return false

    const request = requestFromArgv(argv, app.isPackaged)
    const plain = !runtime.isPrivate && runtime.addresses === undefined && request.kind === 'window' && request.urls.length === 0
    const record = waitingFor(install)
    if (!plain || record === null || record.attempts >= MAX_INSTALL_ATTEMPTS || !installEnabledIn(runtime.dir)) return false
    const problem = reasonNotToInstall(install, record)
    if (problem !== null) {
      log(`${record.version} is not installed: ${problem}`)
      clearWaiting(install)
      return false
    }
    const restart = { args: withoutAddresses(argv.slice(1), app.isPackaged) }
    // Renames are over at once. An installer takes long, with nothing on the screen unless this process says so first.
    if (record.kind === 'deb' || record.kind === 'nsis') {
      const wait = deps.wait ?? (async (ms: number) => { await new Promise((resolve) => setTimeout(resolve, ms)) })
      void app.whenReady().then(async () => {
        try {
          await (deps.showNotice ?? showNoticeWindow)(record.version)
          await wait(NOTICE_MS)
        } catch (error) {
          log(`could not say that an update is being installed: ${String(error)}`)
        }
        // The browser was not loaded: when the installer does not start, only starting again shows one.
        if (!installNow(install, record, restart)) install.relaunch(programOf(install), restart.args)
        app.exit(0)
      }).catch((error: unknown) => {
        log(`the update was not installed: ${String(error)}`)
        app.exit(1)
      })
      return true
    }
    if (!installNow(install, record, restart)) return false
    app.exit(0)
    return true
  } catch (error) {
    log(`the update left from an earlier run was not installed: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}
