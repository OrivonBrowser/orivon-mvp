// The first thing the browser does, before it reads any data: work out which
// browser this process is, point it at that browser's directory, and step aside
// if that browser is already running (a second start of the same profile hands the first what it asks for: a window,
// a private session or its addresses). Runs before anything asks for the data
// directory, because a store that had already read the default directory
// could not be moved.
import { existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { App } from 'electron'
import { parseLaunch, switchesOf } from './launch-context.js'
import { SOURCE_PROGRAM } from './program-names.js'
import type { Launch } from './launch-context.js'
import { launchData, requestFromArgv } from './launch-request.js'
import { forceSettingsFile, heldSettings } from '../settings/settings-file.js'
import { copyPrivateIntegrations } from './private-integrations.js'
import { createPrivateDir, markPrivate, privateDirAt, removePrivateDir, takeAddresses } from './private-session.js'
import { holdsTunnel } from './private-tunnel.js'
import { canWrite } from './unwritable-profile.js'
import { ProfileStore } from './profile-store.js'
import { dropForeignAppImage } from './own-app-image.js'
import type { PeerSource } from './peer-spawn.js'

/** What this process is. */
export interface Runtime {
  readonly launch: Launch
  /** This process's data directory. */
  readonly dir: string
  readonly profiles: ProfileStore
  readonly source: PeerSource
  readonly isPrivate: boolean
  /** The profile this is: `default`, an id, or `private` for a session. */
  readonly profileId: string
  /** The private directory this process made for itself, which nothing else will remove when it ends. Absent when another browser made it or this is a profile. */
  readonly madeDir?: string
  /** The profile directory whose allowed extensions and package preference files this private process still has to copy into its own, before its subsystems start (`copyPrivateExtensions` and `copyPackagePreferences`, which `index.ts` runs): this file runs before the packages' listings are loaded. Absent when another browser made the directory and already copied them. */
  readonly extensionsFrom?: string
  /** The addresses the browser that opened this private session left for it, which its first window opens. */
  readonly addresses?: readonly string[]
  /** The switches of this launch that a process it starts must have too, or it would look for its data somewhere else. */
  readonly inherit: readonly string[]
}

/** Where the data is, whether the sandbox is on and which keyring backend seals secrets: what a peer must be told the way this process was. Nothing else on the command line is passed on (a debugger's port would collide). */
const INHERITED_SWITCHES = ['--user-data-dir=', '--no-sandbox', '--password-store=']

type LaunchApp = Pick<App, 'getPath' | 'setPath' | 'exit' | 'requestSingleInstanceLock' | 'releaseSingleInstanceLock' | 'isPackaged' | 'getAppPath' | 'commandLine' | 'setName' | 'setDesktopName'>

/**
 * A run from source is a program of its own beside an installed package (ADR-0057): its own profile and lock, and a
 * window the dock never files under the package's icon. A launch that names its directory (`--user-data-dir`: a test,
 * `npm run dev`) keeps it. Before anything reads the data directory: Electron has already set it from the name.
 */
export function takeSourceIdentity (app: Pick<LaunchApp, 'isPackaged' | 'setName' | 'setDesktopName' | 'getPath' | 'setPath' | 'commandLine'>, platform: NodeJS.Platform = process.platform): void {
  if (app.isPackaged) return
  app.setName(SOURCE_PROGRAM)
  if (platform === 'linux') app.setDesktopName(`${SOURCE_PROGRAM}.desktop`)
  if (app.commandLine.hasSwitch('user-data-dir')) return
  const dir = join(app.getPath('appData'), SOURCE_PROGRAM)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  app.setPath('userData', dir)
}

/** Null when this process is not to go on: a launch that could not be understood, or a profile that is already open. */
export function startLaunch (app: LaunchApp, argv: readonly string[], env: NodeJS.ProcessEnv = process.env, execPath = process.execPath, tmp = tmpdir(), cannotWrite: (dir: string) => void = () => { app.exit(2) }): Runtime | null {
  takeSourceIdentity(app)
  dropForeignAppImage(env, execPath)
  const home = app.getPath('userData')
  const fail = (problem: string): null => {
    console.error(`[orivon] cannot start: ${problem}`)
    app.exit(2)
    return null
  }

  const parsed = parseLaunch(argv, home)
  if (!parsed.ok) return fail(parsed.problem)
  const { launch } = parsed
  const profiles = new ProfileStore(home)
  const source: PeerSource = { execPath, appPath: app.getAppPath(), packaged: app.isPackaged, appImage: env['APPIMAGE'], env }

  let launched: Launch = launch
  let dir = home
  let profileId = 'default'
  let madeDir: string | undefined
  let extensionsFrom: string | undefined
  let addresses: readonly string[] = []
  if (launch.kind === 'profile') {
    // A profile is made in the browser, never by a typo on a command line.
    if (!existsSync(join(launch.dir, 'profile.json'))) return fail(`there is no profile "${launch.id}"`)
    dir = launch.dir
    profileId = launch.id
  } else if (launch.kind === 'private') {
    // The directory of a private session is deleted when it ends, so one named on a command line must be one this browser made: judged by what is on disk at that place, and used from here on as the path that was
    // judged, never as the text said it.
    const given = launch.dir === null ? null : privateDirAt(launch.dir, tmp)
    if (given === undefined) return fail('that is not the directory of a private session')
    if (given !== null) launched = { ...launch, dir: given }
    if (given === null) {
      try {
        madeDir = createPrivateDir(home, home, tmp, launch.tunnel)
        copyPrivateIntegrations(home, madeDir)
        extensionsFrom = home
      } catch (error) {
        return fail(`the private session could not be set up: ${error instanceof Error ? error.message : String(error)}`)
      }
    } else if (launch.tunnel !== undefined) {
      // The opener wrote this already; written again so that what this process reads first holds whatever the flag says.
      try {
        forceSettingsFile(join(given, 'settings.json'), heldSettings(launch.tunnel))
      } catch (error) {
        return fail(`the private session could not be held to its tunnel: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    dir = given ?? madeDir ?? home
    if (launch.tunnel !== undefined && !holdsTunnel(dir, launch.tunnel)) {
      if (madeDir !== undefined) removePrivateDir(madeDir, tmp)
      return fail(`the private window was asked to go through the tunnel "${launch.tunnel}", which is not installed here, or is switched off, so nothing was opened`)
    }
    if (given !== null) addresses = takeAddresses(given)
    profileId = 'private'
    markPrivate(dir, process.pid)
  }
  if (dir !== home) app.setPath('userData', dir)

  // One browser per profile: a second start of it hands over what it was asked and stops. A private session named
  // on the command line has a directory of its own and no rival.
  if (launch.kind !== 'private') {
    const request = requestFromArgv(argv, app.isPackaged)
    if (!app.requestSingleInstanceLock(launchData(request))) {
      // The lock is a file in the profile: one that cannot be made at all looks the same as another browser holding it.
      if (canWrite(dir)) app.exit(0)
      else cannotWrite(dir)
      return null
    }
    if (request.kind === 'private') {
      // Nothing of this profile is open, so the request is this process: a private session beside the profile's data, with
      // no claim on the profile's lock, which the next start of the profile takes. A start of the profile that
      // reaches the lock in the moment before this release is handed to a process that does not listen, and is lost.
      app.releaseSingleInstanceLock()
      const sessionDir = createPrivateDir(dir, home, tmp)
      launched = { kind: 'private', home, dir: sessionDir, identity: join(dir, 'identity', 'seed.json') }
      copyPrivateIntegrations(dir, sessionDir)
      extensionsFrom = dir
      dir = sessionDir
      madeDir = sessionDir
      profileId = 'private'
      markPrivate(dir, process.pid)
      app.setPath('userData', dir)
    }
  }
  // Said at once, not once the first window is up: until then a second window of this browser would see the profile as
  // not in use, and Delete would remove it from under a browser that is starting.
  if (launched.kind !== 'private') profiles.markRunning(profileId, process.pid)
  const inherit = switchesOf(argv).filter((argument) => INHERITED_SWITCHES.some((switchName) => argument === switchName || argument.startsWith(switchName)))
  // Chromium's own command line as well: a launcher can take a switch back off argv once it has taken effect, and a
  // peer started with the sandbox where this one runs without it aborts on a machine that has none.
  if (!inherit.includes('--no-sandbox') && app.commandLine.hasSwitch('no-sandbox')) inherit.push('--no-sandbox')
  return { launch: launched, dir, profiles, source, isPrivate: launched.kind === 'private', profileId, inherit, ...(madeDir === undefined ? {} : { madeDir }), ...(extensionsFrom === undefined ? {} : { extensionsFrom }), ...(addresses.length === 0 ? {} : { addresses }) }
}
