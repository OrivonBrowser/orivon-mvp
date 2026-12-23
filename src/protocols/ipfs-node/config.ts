// The node's arguments, from the API port, the data directory and the
// person's routing choice. It keeps one SQLite database (with its journal)
// in the data directory, which is all it writes.

import { chmod, mkdir, rm, statfs, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { GUEST_DATA_DIR } from '../local-node/kind.js'
import type { LocalNodeConfig } from '../local-node/protocol.js'
import { ROUTING_OPTION } from './protocol.js'
import type { RoutingMode } from './protocol.js'

export const PROGRAM_NAME = 'ipfs-node'
export const DATABASE_FILE = 'blocks.db'
/** The directory SQLite takes beside the database as its lock. */
export const LOCK_DIRECTORY = `${DATABASE_FILE}.lock`

/**
 * With less than this free a database cannot be relied on: SQLite needs room for its journal even to mark a block it
 * holds as read, and a read it cannot mark is answered with an error.
 */
export const LOW_DISK_BYTES = 64 * 1024 * 1024

/** SQLite's words for a file that no retry will open. */
const DAMAGED = /database disk image is malformed|file is not a database/

/** The node prints what stopped it as `Error: sqlite: <why>`; a database it cannot open ends it before it listens. */
export const DATABASE_STORE = {
  /** Why the database is not to be used for this run, or undefined. A disk that cannot be read about is taken to have room. */
  async unfit (dataDir: string): Promise<string | undefined> {
    // Asked first: over a folder that takes no file the node only learns it from SQLite's lock, after seconds of waiting each run.
    const probe = join(dataDir, '.write')
    try {
      await writeFile(probe, '')
      await rm(probe, { force: true })
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS' || code === 'ENOSPC') return `its folder takes no new file (${code})`
    }
    const free = await statfs(dataDir).then(({ bavail, bsize }) => bavail * bsize, () => undefined)
    return free !== undefined && free < LOW_DISK_BYTES ? `the disk is full or nearly so (${String(Math.round(free / 1048576))} MB free)` : undefined
  },
  failureOf (lines: readonly string[]): 'damaged' | 'unusable' | undefined {
    const said = lines.filter((line) => /sqlite|Error code \d+:/.test(line))
    if (said.length === 0) return undefined
    return said.some((line) => DAMAGED.test(line)) ? 'damaged' : 'unusable'
  },
  /** The database, its journals and its lock, whatever each of them turned out to be. */
  async remove (dataDir: string): Promise<void> {
    for (const name of [DATABASE_FILE, `${DATABASE_FILE}-wal`, `${DATABASE_FILE}-shm`, `${DATABASE_FILE}-journal`, LOCK_DIRECTORY]) {
      await rm(join(dataDir, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  },
  /** With no `--db` the node keeps its database in memory. */
  withoutStore (args: readonly string[]): readonly string[] {
    const at = args.indexOf('--db')
    return at === -1 ? args : [...args.slice(0, at), ...args.slice(at + 2)]
  }
}

/**
 * The lookup services the node asks in `auto` mode, as the one comma list its `--delegated-router` takes, which it
 * races and fails over across. Two, so that one failing, or answered with an error page by a network that hijacks its
 * name, does not stop the other.
 */
export const DELEGATED_ROUTERS = ['https://delegated-ipfs.dev/routing/v1', 'https://cid.contact/routing/v1'] as const

/** The mode a config names; a start that names none, or one this build does not know, asks the network only: the choice that tells no service anything. */
export function routingModeOf (options: LocalNodeConfig['options']): RoutingMode {
  return options?.[ROUTING_OPTION] === 'auto' ? 'auto' : 'light-dht'
}

/** `argv[0]` is the program name. The node listens on loopback only, which `node-net.ts` enforces whatever the address says; the lookup services are named only when the person allows them. */
export function nodeArguments (config: Pick<LocalNodeConfig, 'apiPort' | 'options'>): string[] {
  if (!Number.isInteger(config.apiPort) || config.apiPort < 1 || config.apiPort > 65_535) throw new RangeError('the API port is not a port')
  const routing = routingModeOf(config.options)
  return [
    PROGRAM_NAME,
    '--addr', `127.0.0.1:${String(config.apiPort)}`,
    '--online',
    '--routing-mode', routing,
    ...(routing === 'auto' ? ['--delegated-router', DELEGATED_ROUTERS.join(',')] : []),
    '--db', `${GUEST_DATA_DIR}/${DATABASE_FILE}`,
    '--trace-filter', 'warn'
  ]
}

/**
 * Makes the data directory, and takes away a lock a process left behind. SQLite locks the database with a directory beside it,
 * and a node killed in the middle of a write (the tunnel setting changing under it, a quit) leaves that directory, after which
 * every start fails with "database is locked". One process at a time uses this directory (the supervisor starts the next only
 * after the last has exited), so a lock found here is stale.
 */
export async function prepareDataDir (dataDir: string): Promise<void> {
  await mkdir(dataDir, { recursive: true })
  // One that another program holds for now is left to the node, which says the database is locked and is run again.
  await rm(join(dataDir, LOCK_DIRECTORY), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  // A database marked read-only (a restored backup, a copy off a disc) opens, then fails every read that marks a block.
  await chmod(join(dataDir, DATABASE_FILE), 0o600).catch(() => {})
}
