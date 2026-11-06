// The node's arguments, from the API port, the data directory, the person's routing choice and the relay it publishes through. It keeps
// one SQLite database (with its journal) in the data directory, which is all it writes.

import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { GUEST_DATA_DIR } from '../local-node/kind.js'
import type { LocalNodeConfig } from '../local-node/protocol.js'
import { FEATURES_OPTION, ROUTING_OPTION } from './protocol.js'
import type { RoutingMode } from './protocol.js'
import { RELAY_OPTION, relayAddressProblem } from './relay.js'

export const PROGRAM_NAME = 'ipfs-node'
export const DATABASE_FILE = 'blocks.db'
/** The directory SQLite takes beside the database as its lock. */
export const LOCK_DIRECTORY = `${DATABASE_FILE}.lock`

/**
 * The lookup services the node asks in `auto` mode, as the one comma list its `--delegated-router` takes, which it
 * races and fails over across. Two, so that one failing, or answered with an error page by a network that hijacks its
 * name, does not stop the other.
 */
export const DELEGATED_ROUTERS = ['https://delegated-ipfs.dev/routing/v1', 'https://cid.contact/routing/v1'] as const

/** The size of the node's block store, in bytes. The pins of every partition together may hold half of it, which is the budget `PIN_CAP_BYTES` is a share of. */
export const STORE_CAP_BYTES = 1024 * 1024 * 1024

/** What one partition's pins may hold, in bytes: a sixteenth of the budget all partitions' pins share, so one site that keeps as much as it may leaves room for fifteen others. A node only has the flag when it advertises pinning. */
export const PIN_CAP_BYTES = 32 * 1024 * 1024

/** The mode a config names; a start that names none, or one this build does not know, asks the network only: the choice that tells no service anything. */
export function routingModeOf (options: LocalNodeConfig['options']): RoutingMode {
  return options?.[ROUTING_OPTION] === 'auto' ? 'auto' : 'light-dht'
}

/** Whether the node being started can pin, as its manifest declares: a node built before pinning would refuse the flag that sets its cap. */
function pinsOf (options: LocalNodeConfig['options']): boolean {
  return (options?.[FEATURES_OPTION] ?? '').split(',').includes('pin')
}

/**
 * The relay the node publishes through: only when the manifest declares the build can publish (an older node would refuse `--publish`) and the
 * person's relay is an address the node accepts. A node started without it has no way to announce a site, and its host says so to a page that asks.
 */
export function publishRelayOf (options: LocalNodeConfig['options']): string | undefined {
  const relay = options?.[RELAY_OPTION]
  if (relay === undefined || relayAddressProblem(relay) !== undefined) return undefined
  return (options?.[FEATURES_OPTION] ?? '').split(',').includes('publish') ? relay : undefined
}

/** `argv[0]` is the program name. The node listens on loopback only, which `node-net.ts` enforces whatever the address says; the lookup services are named only when the person allows them. */
export function nodeArguments (config: Pick<LocalNodeConfig, 'apiPort' | 'options'>): string[] {
  if (!Number.isInteger(config.apiPort) || config.apiPort < 1 || config.apiPort > 65_535) throw new RangeError('the API port is not a port')
  const routing = routingModeOf(config.options)
  const relay = publishRelayOf(config.options)
  return [
    PROGRAM_NAME,
    '--addr', `127.0.0.1:${String(config.apiPort)}`,
    '--online',
    '--routing-mode', routing,
    ...(routing === 'auto' ? ['--delegated-router', DELEGATED_ROUTERS.join(',')] : []),
    ...(pinsOf(config.options) ? ['--store-cap-bytes', String(STORE_CAP_BYTES), '--pin-cap-bytes', String(PIN_CAP_BYTES)] : []),
    ...(relay === undefined ? [] : ['--publish', '--relay', relay]),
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
  await rm(join(dataDir, LOCK_DIRECTORY), { recursive: true, force: true })
}
