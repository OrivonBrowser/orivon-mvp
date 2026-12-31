// The update that waits in the shared folder: whether it may be installed, installing it, and forgetting it. Used by
// the browser that closes (installer.ts) and by the start that finds one left (at-start.ts).
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DEB_FOLDER, DEB_HELPER, PKEXEC } from './ability.js'
import { addressed, fileMatches, othersAlive, readReady, readStagedList, writeInstalling, writeOpenAfter, writeReady } from './folder.js'
import type { Folder, ReadyRecord } from './folder.js'
import type { ListCheck } from './list-check.js'
import type { Machine } from './machine.js'
import { isNewer, packageName } from './names.js'
import { beside } from './place.js'
import type { Place } from './place.js'
import { removeLeftovers, swapFolder } from './swap.js'
import type { SwapNames } from './swap.js'

export interface Install {
  readonly folder: Folder
  readonly platform: NodeJS.Platform
  readonly arch: string
  readonly execPath: string
  readonly place: Place
  /** The version of the running program. */
  readonly version: string
  readonly check: ListCheck
  readonly machine: Machine
  readonly env: NodeJS.ProcessEnv
  readonly relaunch: (execPath: string, args: readonly string[]) => void
  readonly log: (line: string) => void
}

/** Restart after installing, with these arguments. */
export interface Restart {
  readonly args: readonly string[]
}

const RUN_ONCE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce'
const RUN_ONCE_VALUE = 'OrivonUpdate'

const registry = (install: Install, args: readonly string[]): boolean =>
  install.machine.runSync(`${install.env['SystemRoot'] ?? 'C:\\Windows'}\\System32\\reg.exe`, args) === 0

const SHAPE_OF_KIND = { appimage: 'appimage', unpacked: 'unpacked', mac: 'mac', nsis: 'nsis', deb: 'folder' } as const

/** The helper's codes for "not now": Orivon still ran, the system was shutting down, the package manager or another run of the helper was busy. */
const BUSY = new Set(['16', '17', '19', '20'])

/** Reads what the .deb's helper left. True when it was too busy to try, and the attempt was given back. */
export function settleHelperExit (install: Install): boolean {
  let code: string
  try { code = readFileSync(install.folder.helperExit, 'utf8').trim() } catch { return false }
  rmSync(install.folder.helperExit, { force: true })
  const record = readReady(install.folder)
  if (!BUSY.has(code) || record === null || record.target !== install.place.target || record.attempts === 0) return false
  writeReady(install.folder, { ...record, attempts: record.attempts - 1 })
  install.log(`the update was not installed yet (helper code ${code})`)
  return true
}

/** The waiting update of this install, when it is newer than the running version. Not yet checked. */
export function waitingFor (install: Install): ReadyRecord | null {
  const record = readReady(install.folder)
  if (record === null || record.target !== install.place.target || SHAPE_OF_KIND[record.kind] !== install.place.shape) return null
  return isNewer(record.version, install.version) ? record : null
}

/** Why `record` may not be installed, or null. Everything it names is checked against the signed list again. */
export function reasonNotToInstall (install: Install, record: ReadyRecord): string | null {
  const signed = readStagedList(install.folder)
  const list = signed === null ? null : install.check(signed.list, signed.signature)
  if (list === null) return 'the signed list of packages is missing or not signed'
  if (list.version !== record.version || !isNewer(record.version, install.version)) return 'the version does not match the signed list'
  const file = list.files.find((entry) => entry.name === packageName(record.kind, record.version, install.arch))
  if (file === undefined || file.name !== record.package) return 'the signed list does not name this package'
  if (!fileMatches(join(install.folder.staged, record.package), file.size, file.sha256)) return 'the package is not the one the list names'
  const staged = beside(install.platform, install.place.target, 'update')
  if (record.kind === 'appimage' && !fileMatches(staged, file.size, file.sha256)) return 'the copy beside the AppImage is not the package'
  if ((record.kind === 'unpacked' || record.kind === 'mac') && !existsSync(staged)) return 'the unpacked copy is gone'
  return null
}

const swapNames = (install: Install): SwapNames => install.place.shape === 'unpacked'
  // The names scripts/release/install-linux.sh knows and cleans up.
  ? { old: `${install.place.target}.old`, held: `${install.place.target}.held` }
  : { old: beside(install.platform, install.place.target, 'old'), held: beside(install.platform, install.place.target, 'held') }

/** The program that starts this install again. */
export function programOf (install: Install): string {
  if (install.place.shape === 'appimage') return install.place.target
  return install.place.shape === 'unpacked' ? join(install.place.target, 'AppRun') : install.execPath
}

/**
 * $1 pkexec, $2 the helper, $3 its folder, $4 open-after, $5 the program, $6 installing.json, $7 where the helper's exit
 * code goes. The program's arguments are the lines of open-after, each passed as it is. The shell waits for the helper,
 * which waits for every Orivon process to end; it is handed the browser's open files, and one of them is the socket the
 * crash handler lives by, so all but the standard three are closed first. For bash: Debian's sh closes no descriptor above 9.
 */
export const DEB_SCRIPT = 'for f in /proc/$$/fd/*; do n=${f##*/}; [ "$n" -gt 2 ] && eval "exec $n>&-"; done 2>/dev/null; "$1" --disable-internal-agent "$2" "$3"; echo $? >"$7"; rm -f "$6"; if [ -e "$4" ]; then after=$4; set -- "$5"; while IFS= read -r a; do set -- "$@" "$a"; done <"$after"; rm -f "$after"; exec "$@"; fi'

function startInstaller (install: Install, record: ReadyRecord, restart: Restart | undefined): boolean {
  const { folder, machine } = install
  const packagePath = join(folder.staged, record.package)
  rmSync(folder.openAfter, { force: true })
  rmSync(addressed(folder), { force: true })
  rmSync(folder.helperExit, { force: true })
  let pid: number | undefined
  if (record.kind === 'deb') {
    if (restart !== undefined) writeOpenAfter(folder, install.platform, restart.args, false)
    // The shell stays pkexec's parent: pkexec refuses a caller whose parent has gone. -p: no BASH_ENV is read.
    pid = machine.startDetached('/bin/bash', ['-p', '-c', DEB_SCRIPT, 'orivon-update', PKEXEC, DEB_HELPER, folder.staged, folder.openAfter, `${DEB_FOLDER}/orivon`, folder.installing, folder.helperExit])
  } else {
    // The installer's finish page waits for a click, so it always runs silently. --force-run starts the default
    // profile with no arguments; with arguments, build/installer.nsh starts Orivon with them instead.
    const forceRun = restart !== undefined && restart.args.length === 0
    if (restart !== undefined && !forceRun) writeOpenAfter(folder, install.platform, restart.args, false)
    const args = ['--updated', '/S', ...(forceRun ? ['--force-run'] : [])]
    // The silent installer removes the old program first: a shutdown in the middle would leave no browser, so Windows
    // is told to run it again at the next sign-in. build/installer.nsh takes this away when it finishes.
    if (!registry(install, ['add', RUN_ONCE, '/v', RUN_ONCE_VALUE, '/t', 'REG_SZ', '/d', `"${packagePath}" ${args.join(' ')}`, '/f'])) {
      install.log('the installer was not started: it could not be set to run again after an interruption')
      return false
    }
    pid = machine.startDetached(packagePath, args, {
      ...install.env,
      ORIVON_OPEN_AFTER: folder.openAfter
    })
  }
  if (pid === undefined) {
    if (record.kind === 'nsis') registry(install, ['delete', RUN_ONCE, '/v', RUN_ONCE_VALUE, '/f'])
    return false
  }
  writeInstalling(folder, { version: record.version, target: record.target }, pid)
  return true
}

/**
 * Installs `record`, already checked. Counted as an attempt before anything is touched, so a version that does not take
 * is not tried for ever. False when this copy is as it was.
 */
export function installNow (install: Install, record: ReadyRecord, restart: Restart | undefined): boolean {
  // Asked again here: checking the package took time, in which a profile can have been opened.
  if (othersAlive(install.folder, install.place.target)) return false
  if (record.kind === 'mac' && install.machine.othersRunFrom(install.place.target)) return false
  writeReady(install.folder, { ...record, attempts: record.attempts + 1 })
  install.log(`installing ${record.version} (${record.kind}, attempt ${String(record.attempts + 1)})`)
  if (record.kind === 'deb' || record.kind === 'nsis') return startInstaller(install, record, restart)
  const { target } = install.place
  const staged = beside(install.platform, target, 'update')
  try {
    if (record.kind === 'appimage') renameSync(staged, target)
    else swapFolder(staged, target, swapNames(install), install.machine.runsFrom)
  } catch (error) {
    install.log(`installing ${record.version} failed: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
  if (restart !== undefined) install.relaunch(programOf(install), restart.args)
  return true
}

/** Forgets the waiting update and removes its files. The claim and the records of living processes stay. */
export function clearWaiting (install: Install): void {
  const { folder, place, platform } = install
  if (platform === 'win32') registry(install, ['delete', RUN_ONCE, '/v', RUN_ONCE_VALUE, '/f'])
  for (const path of [folder.ready, folder.installing, folder.openAfter, addressed(folder), folder.helperExit, folder.staged, folder.download]) rmSync(path, { recursive: true, force: true })
  if (place.shape === 'appimage' || place.shape === 'unpacked' || place.shape === 'mac') {
    for (const suffix of ['update', 'extract']) rmSync(beside(platform, place.target, suffix), { recursive: true, force: true })
  }
}

/** Removes what earlier installs set aside and nothing runs from. Only for a process that has found itself the only one. */
export function removeSetAside (install: Install): void {
  if (install.place.shape !== 'unpacked' && install.place.shape !== 'mac') return
  removeLeftovers(swapNames(install), [beside(install.platform, install.place.target, 'extract')], install.machine.runsFrom)
}
