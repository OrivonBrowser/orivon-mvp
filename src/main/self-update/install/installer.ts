// The installer the scheduler drives: it says whether this copy can replace itself, makes a downloaded package ready,
// and installs it when the last process of the install closes.
import { mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MAX_INSTALL_ATTEMPTS } from '../auto-update-types.js'
import type { Ability, ReadyUpdate, SignedRelease, UpdateInstaller } from '../auto-update-types.js'
import { withoutAddresses } from '../../launch/launch-context.js'
import { abilityOf, DEB_FOLDER } from './ability.js'
import { fileMatchesSoon, folderIn, makeFolders, markInUse, othersAlive, readReady, takeClaim, writeReady } from './folder.js'
import { MANIFEST_NAME, SIGNATURE_NAME } from '../update-manifest.js'
import { builtInListCheck } from './list-check.js'
import type { ListCheck } from './list-check.js'
import { machine as realMachine } from './machine.js'
import type { Machine } from './machine.js'
import { isNewer } from './names.js'
import { placeOf } from './place.js'
import type { Facts } from './place.js'
import { writeRestartMarker } from './restart-marker.js'
import { stageBeside } from './stage-beside.js'
import { clearWaiting, installNow, programOf, reasonNotToInstall, settleHelperExit, waitingFor } from './waiting.js'
import type { Install } from './waiting.js'

export interface InstallerApp {
  readonly getVersion: () => string
  readonly on: (event: 'will-quit', listener: () => void) => unknown
  readonly quit: () => void
  readonly relaunch: (options: { execPath: string, args: string[] }) => void
}

export interface InstallerDeps {
  readonly app: InstallerApp
  readonly facts: Facts
  /** The command line this process started with. */
  readonly argv: readonly string[]
  /** The folder every profile of this install shares (`runtime.profiles.registryDir`). */
  readonly registryDir: string
  /** This process's own data folder, where the note to restore the windows goes. */
  readonly profileDir: string
  /** The `updates.install` setting, read now. */
  readonly installEnabled: () => boolean
  /** Whether the system is ending the session. */
  readonly systemEnding: () => boolean
  /** `shell/closing/quit-gate.ts`'s `whenPagesAllow`. */
  readonly whenPagesAllow: (then: () => void) => void
  readonly check?: ListCheck
  readonly machine?: Machine
  readonly env?: NodeJS.ProcessEnv
  readonly log?: (line: string) => void
}

export interface Installer extends UpdateInstaller {
  /** Whether another process of this install is open, which keeps an update from being installed at this close. */
  readonly othersOpen: () => boolean
}

/** Makes the installer and hooks the install into `will-quit`. Every process of the browser makes one, private sessions included: any of them can be the last. */
export function createInstaller (deps: InstallerDeps): Installer {
  const { app, facts, registryDir } = deps
  const machine = deps.machine ?? realMachine
  const env = deps.env ?? process.env
  const log = deps.log ?? ((line: string) => { console.log(`[self-update] ${line}`) })
  const folder = folderIn(registryDir)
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
  try { markInUse(folder, place.target) } catch (error) { log(`could not record this process: ${String(error)}`) }

  let asked: Ability | undefined
  const ability = async (): Promise<Ability> => asked ??= await abilityOf({
    facts,
    disk: machine,
    debOwned: async () => {
      if (place.target !== DEB_FOLDER) return false
      try {
        const { code, stdout } = await machine.run('/usr/bin/dpkg', ['-S', facts.execPath], undefined, 10_000)
        return code === 0 && stdout.startsWith('orivon:')
      } catch {
        return false
      }
    },
    programFolders: ['ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432'].map((name) => env[name] ?? '')
  })

  const ready = (): ReadyUpdate | null => {
    settleHelperExit(install)
    const record = waitingFor(install)
    return record === null ? null : { version: record.version, kind: record.kind, attempts: record.attempts }
  }

  const prepare = async (release: SignedRelease, path: string): Promise<ReadyUpdate> => {
    const able = await ability()
    if (!able.ok) throw new Error(able.words)
    const list = install.check(release.list, release.signature)
    if (list === null || list.version !== release.version) throw new Error('the list of packages is not signed for this version')
    if (!isNewer(list.version, install.version)) throw new Error(`${list.version} is not newer than ${install.version}`)
    const name = able.packageName(list.version)
    const file = list.files.find((entry) => entry.name === name)
    if (file === undefined) throw new Error(`the release has no package ${name}`)
    if (!await fileMatchesSoon(path, file.size, file.sha256)) throw new Error('the downloaded package is not the one the list names')

    const before = readReady(folder)
    const attempts = before !== null && before.version === list.version && before.target === place.target ? before.attempts : 0
    makeFolders(folder)
    rmSync(folder.ready, { force: true })
    rmSync(folder.staged, { recursive: true, force: true })
    mkdirSync(folder.staged, { mode: 0o700 })
    const kept = join(folder.staged, name)
    try { renameSync(path, kept) } catch { await copyFile(path, kept) }
    writeFileSync(join(folder.staged, MANIFEST_NAME), release.list, { mode: 0o600 })
    writeFileSync(join(folder.staged, SIGNATURE_NAME), release.signature, { mode: 0o600 })
    try {
      await stageBeside({ kind: able.kind, packagePath: kept, target: place.target, workDir: folder.root, platform: facts.platform, machine })
      // Unpacking runs the package, which must still be what was checked.
      if (!await fileMatchesSoon(kept, file.size, file.sha256)) throw new Error('the package changed while it was made ready')
    } catch (error) {
      rmSync(folder.staged, { recursive: true, force: true })
      throw error
    }
    writeReady(folder, { version: list.version, kind: able.kind, target: place.target, attempts, package: name })
    log(`${list.version} is ready (${able.kind}, ${String(statSync(kept).size)} bytes)`)
    return { version: list.version, kind: able.kind, attempts }
  }

  let restart = false
  const restartArgs = (): string[] => withoutAddresses(deps.argv.slice(1), facts.packaged)

  // Synchronous: the process is about to end.
  app.on('will-quit', () => {
    let done = false
    try {
      const record = waitingFor(install)
      const serious = record !== null && (record.kind === 'deb' || record.kind === 'nsis')
      if (record !== null && record.attempts < MAX_INSTALL_ATTEMPTS && deps.installEnabled() && !(serious && deps.systemEnding()) && !othersAlive(folder, place.target)) {
        const problem = reasonNotToInstall(install, record)
        if (problem === null) done = installNow(install, record, restart ? { args: restartArgs() } : undefined)
        else {
          log(`${record.version} is not installed: ${problem}`)
          clearWaiting(install)
        }
      }
    } catch (error) {
      log(`installing failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    // A restart that was asked for happens whether or not the install did.
    if (restart && !done) install.relaunch(programOf(install), restartArgs())
  })

  return {
    ability,
    downloadDir: folder.download,
    claim: () => takeClaim(folder),
    prepare: async (release, path) => { mkdirSync(folder.root, { recursive: true, mode: 0o700 }); return await prepare(release, path) },
    ready,
    discard: async () => { clearWaiting(install) },
    restartNow: () => {
      deps.whenPagesAllow(() => {
        restart = true
        try { writeRestartMarker(deps.profileDir) } catch (error) { log(`could not leave the note to restore the windows: ${String(error)}`) }
        app.quit()
      })
    },
    othersOpen: () => othersAlive(folder, place.target)
  }
}
