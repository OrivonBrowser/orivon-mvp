// Replacing a file or a folder by renames, and removing what an earlier install set aside. Synchronous: it runs while
// the browser is closing.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/** Whether the lines of `ps -axo uid=,comm=` hold a program inside `folder`; with `ownUid`, one of another account. */
export function listedRunsFrom (listed: string, folder: string, ownUid?: number): boolean {
  return listed.split('\n').some((line) => {
    const found = /^\s*(\d+)\s+(.*)$/.exec(line)
    return found !== null && found[2]?.startsWith(`${folder}/`) === true && Number(found[1]) !== ownUid
  })
}

function macRunsFrom (folder: string, ownUid?: number): boolean {
  try {
    return listedRunsFrom(execFileSync('/bin/ps', ['-axo', 'uid=,comm='], { encoding: 'utf8', maxBuffer: 1 << 24, timeout: 10_000 }), realpathSync(folder), ownUid)
  } catch {
    return false
  }
}

/** Whether another account runs a program from inside `folder`: on a Mac its processes are not in this account's records. */
export function othersRunFrom (folder: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'darwin' && macRunsFrom(folder, process.getuid?.())
}

/** Whether a process runs its program from inside `folder`. Linux and macOS can say; elsewhere it is false. */
export function runsFrom (folder: string, proc = '/proc', platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'darwin') return macRunsFrom(folder)
  let names: string[]
  let real: string
  try {
    names = readdirSync(proc)
    real = `${realpathSync(folder)}/`
  } catch {
    return false
  }
  return names.some((name) => {
    if (!/^\d+$/.test(name)) return false
    try { return readlinkSync(join(proc, name, 'exe')).startsWith(real) } catch { return false }
  })
}

export interface SwapNames {
  /** Where the old copy goes. */
  readonly old: string
  /** Where an old copy that is still in use goes so that `old` is free; the process id is added. */
  readonly held: string
}

/**
 * Puts the folder `staged` where `target` is: the old one is set aside, and put back when the second rename fails. The
 * old one is left there, since this process may run from it; `removeLeftovers` takes it away at a later start.
 */
export function swapFolder (staged: string, target: string, names: SwapNames, inUse: (folder: string) => boolean = runsFrom, pid = process.pid): void {
  if (existsSync(names.old)) {
    if (inUse(names.old)) renameSync(names.old, `${names.held}.${pid}`)
    else rmSync(names.old, { recursive: true, force: true })
  }
  renameSync(target, names.old)
  try {
    renameSync(staged, target)
  } catch (error) {
    renameSync(names.old, target)
    throw error
  }
}

/** Removes the copies an install set aside, and unfinished ones, that nothing runs from. */
export function removeLeftovers (names: SwapNames, extra: readonly string[] = [], inUse: (folder: string) => boolean = runsFrom): void {
  let held: string[] = []
  try {
    held = readdirSync(dirname(names.held)).filter((name) => name.startsWith(`${basename(names.held)}.`)).map((name) => join(dirname(names.held), name))
  } catch { /* no such folder */ }
  for (const folder of [names.old, ...held, ...extra]) {
    if (existsSync(folder) && !inUse(folder)) rmSync(folder, { recursive: true, force: true })
  }
}
