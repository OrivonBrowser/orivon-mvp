// The system half of `DirectoryHandle.watch`: Node's `fs.watch` under one folder. Why Linux keeps one watch per folder
// instead of Node's recursive form: ./DESIGN.md section Watching a folder.

import { closeSync, constants, lstatSync, openSync, readFileSync, realpathSync, watch as fsWatch } from 'node:fs'
import type { BigIntStats, FSWatcher } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, join, win32 } from 'node:path'
import { confinePath } from '../policy/paths.js'
import type { SystemWatch, SystemWatchRequest, FolderWatcher } from '../fs-contracts.js'

/** The browser's own ceiling on system watches, all apps together, when a quarter of the person's supply is larger. */
const MOST_WATCHES = 32_768
/** The kernel's smallest usual default, assumed when its limit cannot be read. */
const ASSUMED_SUPPLY = 8_192

/** Every program of the person shares one supply of inotify watches: never more than a quarter of it is taken. */
export function watchSupply (platform: NodeJS.Platform = process.platform, read: () => string = () => readFileSync('/proc/sys/fs/inotify/max_user_watches', 'utf8')): number {
  if (platform !== 'linux') return MOST_WATCHES
  let supply = ASSUMED_SUPPLY
  try {
    const said = Number.parseInt(read(), 10)
    if (said > 0) supply = said
  } catch {}
  return Math.min(MOST_WATCHES, Math.floor(supply / 4))
}

/** Thrown when the budget, or the system's own supply, has no watch left. */
export class WatchLimit extends Error {}

const errnoOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code
const OUT_OF_WATCHES: ReadonlySet<string | undefined> = new Set(['ENOSPC', 'EMFILE', 'ENFILE'])

interface Watched { readonly watcher: FSWatcher, readonly ino: bigint, readonly dev: bigint }

export function createFolderWatcher (platform: NodeJS.Platform = process.platform, systemWatch: typeof fsWatch = fsWatch): FolderWatcher {
  const perFolder = platform === 'linux'

  return { supply: () => watchSupply(platform), watch }

  async function watch ({ folder, recursive, budget, onChange, onEnd }: SystemWatchRequest): Promise<SystemWatch> {
    const nodes = new Map<string, Watched>()
    let closed = false
    // Folders that appear are read one walk at a time, so a burst of new ones never reads them all at once.
    let walks: Promise<void> = Promise.resolve()

    const absolute = (rel: string): string => rel === '' ? folder : join(folder, rel)

    function drop (rel: string): void {
      const node = nodes.get(rel)
      if (node === undefined) return
      nodes.delete(rel)
      node.watcher.close()
      budget.give()
    }

    function dropTree (rel: string): void {
      if (!nodes.has(rel)) return
      for (const key of [...nodes.keys()]) if (key === rel || key.startsWith(`${rel}/`)) drop(key)
    }

    function close (): void {
      closed = true
      for (const key of [...nodes.keys()]) drop(key)
    }

    function end (reason: 'gone' | 'limit'): void {
      if (closed) return
      close()
      onEnd(reason)
    }

    function isStillThere (rel: string): boolean {
      const node = nodes.get(rel)
      try {
        const now = lstatSync(absolute(rel), { bigint: true })
        return node !== undefined && now.isDirectory() && now.ino === node.ino && now.dev === node.dev
      } catch { return false }
    }

    function exists (rel: string): boolean {
      try { lstatSync(join(folder, rel)); return true } catch { return false }
    }

    /** Watches the one folder at `rel`. A link anywhere on the way to it is refused, never followed. */
    function add (rel: string): void {
      if (closed || nodes.has(rel)) return
      if (!budget.take()) throw new WatchLimit()
      let fd: number | undefined
      let added = false
      try {
        const path = absolute(rel)
        let target = path
        let found: BigIntStats
        if (perFolder) {
          // Watched through an open descriptor, so what is watched is the very folder just checked.
          fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
          // With the '/.', the folder's own changes are named '.', which no child can be.
          target = `/proc/self/fd/${fd}/.`
          if (realpathSync(`/proc/self/fd/${fd}`) !== path) throw Object.assign(new Error('a link'), { code: 'ENOTDIR' })
          found = lstatSync(path, { bigint: true })
        } else {
          found = lstatSync(path, { bigint: true })
          if (!found.isDirectory() || realpathSync(path) !== path) throw Object.assign(new Error('not a folder'), { code: 'ENOTDIR' })
        }
        // The name the system gives the folder's own changes; off Linux a child of that name is told apart below.
        const self = perFolder ? '.' : basename(path)
        const watcher = systemWatch(target, { persistent: false, recursive: recursive && !perFolder }, (type, name) => { heard(rel, self, type, name) })
        watcher.on('error', () => { failed(rel) })
        nodes.set(rel, { watcher, ino: found.ino, dev: found.dev })
        added = true
      } catch (error) {
        if (OUT_OF_WATCHES.has(errnoOf(error))) throw new WatchLimit()
        throw error
      } finally {
        if (fd !== undefined) closeSync(fd)
        if (!added) budget.give()
      }
    }

    function failed (rel: string): void {
      if (closed) return
      if (isStillThere(rel)) onChange('missed', rel === '' ? '.' : rel)
      else if (rel === '') end('gone')
      else dropTree(rel)
    }

    function heard (at: string, self: string, type: string, name: string | Buffer | null): void {
      if (closed || !nodes.has(at)) return
      if (name === null || String(name) === '') {
        if (at === '' && !isStillThere('')) end('gone')
        else onChange('missed', at === '' ? '.' : at)
        return
      }
      // Windows names the watched folder by a full path only while it is being removed, and says so without end, with the
      // folder still there to `lstat` for as long as the watch holds it open.
      if (platform === 'win32' && win32.isAbsolute(String(name))) {
        end('gone')
        return
      }
      const heardName = platform === 'win32' ? String(name).replaceAll('\\', '/') : String(name)
      const rel = at === '' ? heardName : `${at}/${heardName}`
      if (heardName === self) {
        if (type === 'rename' && !isStillThere(at)) {
          if (at === '') end('gone')
          return
        }
        if (perFolder || !exists(rel)) return
      }
      // Textual only: nothing is read from the disk to build an event, and no watch is ever held behind a link.
      if (!confinePath(folder, rel, (path) => path).ok) return
      onChange(type === 'rename' ? 'entry' : 'content', rel)
      if (type === 'rename' && recursive && perFolder) follow(rel)
    }

    /** A name under a recursive watch changed: whatever was watched there is let go, and a folder there now is watched. */
    function follow (rel: string): void {
      // The system also says 'rename' when only a folder's dates or permissions changed: the same folder is kept.
      if (nodes.has(rel) && isStillThere(rel)) return
      dropTree(rel)
      try {
        if (!lstatSync(join(folder, rel)).isDirectory()) return
        add(rel)
      } catch (error) {
        if (error instanceof WatchLimit) end('limit')
        return
      }
      walks = walks.then(async () => { await walk(rel, true) }).catch(() => { end('limit') })
    }

    /** Watches every folder below `rel`; `announce` also says each name found, made before its folder was watched. */
    async function walk (from: string, announce: boolean): Promise<void> {
      const queue = [from]
      for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
        if (closed) return
        let entries
        try { entries = await readdir(absolute(at), { withFileTypes: true }) } catch { continue }
        for (const entry of entries) {
          if (closed || !nodes.has(at)) break
          const rel = at === '' ? entry.name : `${at}/${entry.name}`
          if (announce) onChange('entry', rel)
          if (!entry.isDirectory()) continue
          try {
            add(rel)
            queue.push(rel)
          } catch (error) {
            // A folder that cannot be read, or that went away meanwhile, is left out.
            if (error instanceof WatchLimit) throw error
          }
        }
      }
    }

    try {
      add('')
      if (recursive && perFolder) await walk('', false)
    } catch (error) {
      close()
      throw error
    }
    return { close }
  }
}
