// A private session's directory: made fresh, holding a copy of the preferences (settings,
// keyboard shortcuts, search engines) it began with and nothing else, and removed when the session is over. The
// extensions the opening profile allows in private windows are copied in after it is made, asynchronously
// (./private-extensions.ts), before anything starts in it. Deleting it
// is never claimed to happen inside the dying process: Chromium writes after quit
// and Windows will not delete a file that is open. The browser that opened the
// session removes it when the process exits; a session that made its own directory
// (no browser opened it) has `removeAfterExit` do it, and the next start of any
// browser sweeps what a crash or Windows left. A session another browser opened has the same cleaner beside its opener's
// removal, since that browser may close first.
import { spawn as nodeSpawn } from 'node:child_process'
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, uptime } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { NYM_HELD_SETTINGS, forceSettingsFile } from '../settings/settings-file.js'
import { copyPublicSeed } from './public-seed.js'
import { urlsFromArgv } from './launch-context.js'
import type { PrivateTunnel } from './launch-context.js'
import { isPidRecordAlive, machineBootId, pidRecordFor, pidRecordFrom, processIsAlive } from './pid-liveness.js'
import type { PidRecord } from './pid-liveness.js'

export const PRIVATE_PREFIX = 'orivon-private-'
const MARKER = '.orivon-private.json'
/** mkdtemp's suffix: six characters. */
const NAME = new RegExp(`^${PRIVATE_PREFIX}[A-Za-z0-9]{6}$`)
/** A directory with no marker yet may be one whose process has not written it. */
export const GRACE_MS = 10 * 60 * 1000

/** What a private session starts with, copied from the profile that opened it: its settings,
 * keyboard shortcuts and search engines -- all preferences -- plus the public seed (./public-seed.ts); the extensions the
 * profile allows in private windows and the new tab's picture come after, asynchronously, from ./private-extensions.ts and ./private-picture.ts. Never
 * history, bookmarks, grants, apps, identity, site data, or zoom.json: a list of sites visited,
 * not a preference. */
export const SNAPSHOT_FILES = ['settings.json', 'shortcuts.json', 'search-engines.json'] as const

/**
 * Makes the directory. `from` is the opening profile's directory, `home` the default profile's. With a `tunnel`, the copy of
 * the settings is written holding it before anything can read it, whatever the opening profile has chosen; when that cannot
 * be written the directory is removed and this throws, because a session held to a tunnel must not start without it.
 */
export function createPrivateDir (from: string, home: string, tmp = tmpdir(), tunnel?: PrivateTunnel): string {
  const dir = mkdtempSync(join(tmp, PRIVATE_PREFIX))
  try {
    chmodSync(dir, 0o700)
    for (const file of SNAPSHOT_FILES) {
      if (existsSync(join(from, file))) cpSync(join(from, file), join(dir, file))
    }
    copyPublicSeed(home, dir)
    if (tunnel === 'nym') forceSettingsFile(join(dir, 'settings.json'), NYM_HELD_SETTINGS)
  } catch (error) {
    removePrivateDir(dir, tmp)
    throw error
  }
  return dir
}

/** The session says it is running, and which process it is. The boot time
 * recorded beside the pid is what lets a later sweep tell this process from
 * one the OS has since reused the pid for (pid-liveness.ts). */
export function markPrivate (dir: string, pid: number, now = Date.now(), uptimeSec = uptime(), bootId = machineBootId()): void {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileSync(join(dir, MARKER), JSON.stringify({ ...pidRecordFor(pid, now, uptimeSec, bootId), startedAt: now }))
  } catch {
    // The sweep then treats it as a directory whose process has not said, and waits out the grace.
  }
}

/** The addresses a new session is to open, left in its own directory: every account of the computer can read a command line. */
const ADDRESSES = '.orivon-open.json'

export function leaveAddresses (dir: string, addresses: readonly string[]): void {
  if (addresses.length > 0) writeFileSync(join(dir, ADDRESSES), JSON.stringify(addresses), { mode: 0o600 })
}

/** Read once, and removed. */
export function takeAddresses (dir: string): string[] {
  const path = join(dir, ADDRESSES)
  try {
    const left: unknown = JSON.parse(readFileSync(path, 'utf8'))
    rmSync(path, { force: true })
    return urlsFromArgv(Array.isArray(left) ? left.filter((entry) => typeof entry === 'string') : [])
  } catch {
    return []
  }
}

export const isPrivateDirName = (name: string): boolean => NAME.test(name)

/** Removes a private directory: only one made here (named as mkdtemp names it, directly under the temp directory, no link). */
export function removePrivateDir (dir: string, tmp = tmpdir()): boolean {
  const target = resolve(dir)
  if (dirname(target) !== resolve(tmp) || !isPrivateDirName(basename(target))) return false
  try {
    if (!lstatSync(target).isDirectory()) return false
    // Retried: on Windows a file Chromium has just closed is briefly still open.
    rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    return !existsSync(target)
  } catch {
    return false
  }
}

/** Waits, in a program of its own, for the process `$1` to end and then removes the directory `$2`; gives up waiting after a minute. */
const CLEANER = 'n=0; while kill -0 "$1" 2>/dev/null && [ "$n" -lt 60 ]; do n=$((n+1)); sleep 1; done; rm -rf -- "$2"'

/** Has the system remove a private directory once the process that used it has ended, which a removal from inside that
 * process cannot do: Chromium writes after it. False where that cannot be done (no `sh` on Windows) or the directory is
 * not one made here; the caller then removes it itself and the sweep takes what is left. */
export function removeAfterExit (dir: string, pid: number, tmp = tmpdir(), platform: NodeJS.Platform = process.platform, spawn: typeof nodeSpawn = nodeSpawn): boolean {
  const target = resolve(dir)
  if (platform === 'win32' || dirname(target) !== resolve(tmp) || !isPrivateDirName(basename(target))) return false
  try {
    const cleaner = spawn('/bin/sh', ['-c', CLEANER, 'orivon-private-cleanup', String(pid), target], { detached: true, stdio: 'ignore' })
    cleaner.on('error', () => {})
    cleaner.unref()
    return true
  } catch {
    return false
  }
}

/** The directory this process is to remove once it has ended: a private session's own, whoever made it, so that it goes
 * when the browser that opened it has gone. None while a restart is about to start in it again (one handed this
 * directory; a session that made its own restarts into a new one). */
export function privateDirToRemove (runtime: { readonly isPrivate: boolean, readonly dir: string, readonly madeDir?: string }, restarting: boolean): string | undefined {
  if (!runtime.isPrivate || (restarting && runtime.madeDir === undefined)) return undefined
  return runtime.dir
}

export interface SweepOptions {
  readonly tmp?: string
  readonly now?: number
  /** The machine's uptime, for the boot-time check pid-liveness.ts does before trusting `isAlive`. */
  readonly uptimeSec?: number
  /** This boot's id, for the same check: `undefined` where the system has none. */
  readonly bootId?: string | undefined
  readonly isAlive?: (pid: number) => boolean
  /** The user id that must own a directory for it to be removed. Absent where there is none (Windows). */
  readonly uid?: number | undefined
}

/** Removes the private directories of sessions that are over: those owned by this user, not a link, whose process is gone
 * (or, with no marker, that are older than the grace). Never throws. Returns the names removed. */
export function sweepPrivateDirs (options: SweepOptions = {}): string[] {
  const tmp = options.tmp ?? tmpdir()
  const now = options.now ?? Date.now()
  const uptimeSec = options.uptimeSec ?? uptime()
  const isAlive = options.isAlive ?? processIsAlive
  const bootId = 'bootId' in options ? options.bootId : machineBootId()
  const uid = 'uid' in options ? options.uid : process.getuid?.()
  const removed: string[] = []
  let names: string[]
  try {
    names = readdirSync(tmp)
  } catch {
    return removed
  }
  for (const name of names) {
    if (!isPrivateDirName(name)) continue
    const dir = join(tmp, name)
    try {
      const stat = lstatSync(dir)
      if (!stat.isDirectory() || (uid !== undefined && stat.uid !== uid)) continue
      const record = readMarker(dir)
      if (record === null ? now - stat.mtimeMs < GRACE_MS : isPidRecordAlive(record, isAlive, now, uptimeSec, bootId)) continue
      if (removePrivateDir(dir, tmp)) removed.push(name)
    } catch {
      // Gone already, or not ours to look at.
    }
  }
  return removed
}

function readMarker (dir: string): PidRecord | null {
  try {
    return pidRecordFrom(readFileSync(join(dir, MARKER), 'utf8'))
  } catch {
    return null
  }
}
