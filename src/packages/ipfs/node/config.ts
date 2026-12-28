// The node's arguments, from the API port, the data directory, the person's routing choice, the relay and the port it publishes through and the secret that
// seals its keys. It writes two SQLite databases (with their journals) in the data directory: the cache, and the keys of a node that keeps keys (every start of a build that seals them).

import { GUEST_DATA_DIR } from '../../../protocols/local-node/kind.js'
import type { LocalNodeConfig } from '../../../protocols/local-node/protocol.js'
import { FEATURES_OPTION, PUBLISH_PORT_OPTION, PUBLISH_PUNCH_OPTION, PUNCH_PORT_OPTION, ROUTING_OPTION } from './protocol.js'
import type { RoutingMode } from './protocol.js'
import { KEEP_ANNOUNCED_OPTION, RELAY_OPTION, relayAddressProblem } from './relay.js'

export const PROGRAM_NAME = 'ipfs-node'
export const DATABASE_FILE = 'blocks.db'
/** The file the node reads the computer's extra trusted roots from, as PEM (`./extra-roots.ts`). */
export const EXTRA_ROOTS_FILE = 'extra-roots.pem'
/** The directory SQLite takes beside the database as its lock. */
export const LOCK_DIRECTORY = `${DATABASE_FILE}.lock`
/** The sealed IPNS keys and node identity of a node that keeps keys, beside the cache and not part of it: clearing cached data leaves this file. */
export const KEYS_FILE = 'keys.db'
/** The lock directory the keys file takes while the node holds it open. */
export const KEYS_LOCK_DIRECTORY = `${KEYS_FILE}.lock`
/** What the node takes as `--key-secret`: 32 to 128 hexadecimal characters, an even number of them. */
export const KEY_SECRET = /^(?:[0-9a-f]{2}){16,64}$/

/**
 * The lookup services the node asks in `auto` mode, as the one comma list its `--delegated-router` takes, which it
 * races and fails over across. Two, so that one failing, or answered with an error page by a network that hijacks its
 * name, does not stop the other.
 */
export const DELEGATED_ROUTERS = ['https://delegated-ipfs.dev/routing/v1', 'https://cid.contact/routing/v1'] as const

/** The size of the node's block store, in bytes. The pins of every partition together may hold half of it, which is the budget `PIN_CAP_BYTES` is a share of. */
export const STORE_CAP_BYTES = 8 * 1024 * 1024 * 1024

/** What one partition's pins may hold, in bytes: an eighth of the budget all partitions' pins share, so one site that keeps as much as it may leaves room for seven others. A node only has the flag when it advertises pinning. */
export const PIN_CAP_BYTES = 512 * 1024 * 1024

/** The requests the node answers at once; a further one waits `NODE_QUEUE_TIMEOUT_MS` for a place and is then answered 503. The block reads of the browser's two readers, the record and provider reads and the read-back of a keep take these places (`tests/read-limits.test.ts`); a keep, a name and a lookup wait for one when the readers hold them all. */
export const NODE_REQUEST_PLACES = 108
export const NODE_QUEUE_TIMEOUT_MS = 30_000

/** The mode a config names; a start that names none, or one this build does not know, asks the network only: the choice that tells no service anything. */
export function routingModeOf (options: LocalNodeConfig['options']): RoutingMode {
  return options?.[ROUTING_OPTION] === 'auto' ? 'auto' : 'light-dht'
}

/** Whether the manifest names `feature` among what the node being started can do. */
function declares (options: LocalNodeConfig['options'], feature: string): boolean {
  return (options?.[FEATURES_OPTION] ?? '').split(',').includes(feature)
}

/** Whether the node being started can pin, as its manifest declares: a node built before pinning would refuse the flag that sets its cap. */
function pinsOf (options: LocalNodeConfig['options']): boolean {
  return declares(options, 'pin')
}

/**
 * What a start that publishes is given: the relay the person named, if any, and how the node is reached otherwise. `port` is the port it listens on
 * and `punch` the port it dials from to punch a hole; at most one of the two, because the node refuses both. At least one of the three, because the
 * node needs a way to be reached.
 */
export interface PublishPlan {
  readonly relay: string | undefined
  readonly port: number | undefined
  readonly punch: number | undefined
}

/**
 * Whether this start publishes, and how it is reached. It publishes only when the manifest declares the build can (an older node would refuse
 * `--publish`) and keeps its keys sealed (a build that does not would keep them in plain), the person has not switched announcing off, and
 * there is a way to be reached: a valid relay the person named, which opens no listener, the port main handed over once publishing is on, which the
 * node listens on and the router was asked to forward, or, when the router mapped none and the build declares `punch`, the port the node dials from to
 * punch a hole, with the node listening on nothing. A node that follows a tunnel listens nowhere and cannot choose the port it dials from, so it has
 * only the relay. Without a way, a page that asks to announce is told `unavailable` by the host.
 */
export function publishPlanOf (options: LocalNodeConfig['options'], routed?: boolean): PublishPlan | undefined {
  if (options?.[KEEP_ANNOUNCED_OPTION] === '0') return undefined
  if (!declares(options, 'publish') || !declares(options, 'sealed-keys')) return undefined
  const text = options?.[RELAY_OPTION]
  const relay = text !== undefined && relayAddressProblem(text) === undefined ? text : undefined
  const listen = routed === true ? undefined : portOf(options?.[PUBLISH_PORT_OPTION])
  const dial = routed === true || options?.[PUBLISH_PUNCH_OPTION] !== '1' || !declares(options, 'punch') ? undefined : portOf(options?.[PUNCH_PORT_OPTION])
  const punch = dial !== undefined && dial !== listen ? dial : undefined
  const port = punch === undefined ? listen : undefined
  return relay === undefined && port === undefined && punch === undefined ? undefined : { relay, port, punch }
}

/**
 * Whether this start keeps keys: the build says it keeps them sealed (`sealed-keys`) and the person has not switched announcing off. It does not depend on a way to be
 * reached or on a person's yes to publishing: the key routes, the put of a record somebody else signed and the checked 404 answer on a node started without `--publish`, so a
 * site that makes a key, lists its keys or puts a name before it has published anything is answered by a node that already holds its keys. The key argument is therefore given
 * to every start of such a build, and the node's page asks the keyring for the same starts and no others (`startSecretOf` in `secret.ts`), so the two cannot disagree. A publishing start is
 * always a keyed one.
 */
export function keyedStartOf (options: LocalNodeConfig['options']): boolean {
  return options?.[KEEP_ANNOUNCED_OPTION] !== '0' && declares(options, 'sealed-keys')
}

/** Whether this start is given `--keep`, without which the node answers no route that writes into its store (add, pin, import) and names none of them on `/health`. */
function keepsOf (options: LocalNodeConfig['options']): boolean {
  return ['add', 'pin', 'car'].some((feature) => declares(options, feature))
}

/** A port from an option main sets: a whole number from 1024 to 65535, else none. */
function portOf (text: string | undefined): number | undefined {
  const port = text !== undefined && /^[1-9][0-9]{3,4}$/u.test(text) ? Number(text) : Number.NaN
  return port >= 1024 && port <= 65_535 ? port : undefined
}

/** The one port a node of this config may listen on beyond its API port, or none. */
export function publishListenPort (config: Pick<LocalNodeConfig, 'options' | 'routed'>): number | undefined {
  return publishPlanOf(config.options, config.routed)?.port
}

/**
 * The one port a node of this config may dial from, or none. Only a node that is started to punch a hole has
 * one, and it is the port the node is given as `--punch-port`; a node that listens, or follows a tunnel, or has no way to be reached dials from the ports
 * the system picks.
 */
export function punchSourcePort (config: Pick<LocalNodeConfig, 'options' | 'routed'>): number | undefined {
  return publishPlanOf(config.options, config.routed)?.punch
}

/**
 * How a node that keeps keys keeps them for this start: sealed under the secret main handed over when the secret store holds it for later
 * starts, and in memory otherwise. A secret that lives for this run only would seal a file no later start could open.
 */
function keyArguments (secret: LocalNodeConfig['secret']): string[] {
  return secret?.kept === true && KEY_SECRET.test(secret.value) ? ['--key-secret', secret.value] : ['--keys-in-memory']
}

/**
 * The arguments of a node that keeps nothing: no database, and nothing that needs one (its keys, publishing, what a site pins). What it fetches is held in memory for the run, inside the node's own bound.
 */
export function storelessArguments (config: Pick<LocalNodeConfig, 'apiPort' | 'options' | 'routed'>): string[] {
  const args = nodeArguments({ apiPort: config.apiPort, ...(config.routed === undefined ? {} : { routed: config.routed }), options: { ...config.options, [KEEP_ANNOUNCED_OPTION]: '0', [FEATURES_OPTION]: '' } })
  const at = args.indexOf('--db')
  return [...args.slice(0, at), ...args.slice(at + 2)]
}

/** `argv[0]` is the program name. The node listens on loopback only, and on the one port `publishListenPort` names while it publishes (none while it punches); the lookup services are named only when the person allows them. A build that keeps its keys sealed is given the key argument on every start, publishing or not (`keyedStartOf`). The secret is an argument of this start alone: it is in no option and no file. */
export function nodeArguments (config: Pick<LocalNodeConfig, 'apiPort' | 'options' | 'routed' | 'secret'>): string[] {
  if (!Number.isInteger(config.apiPort) || config.apiPort < 1 || config.apiPort > 65_535) throw new RangeError('the API port is not a port')
  const routing = routingModeOf(config.options)
  const plan = publishPlanOf(config.options, config.routed)
  return [
    PROGRAM_NAME,
    '--addr', `127.0.0.1:${String(config.apiPort)}`,
    '--online',
    '--max-concurrent-requests', String(NODE_REQUEST_PLACES),
    '--request-queue-timeout-ms', String(NODE_QUEUE_TIMEOUT_MS),
    '--routing-mode', routing,
    ...(routing === 'auto' ? ['--delegated-router', DELEGATED_ROUTERS.join(',')] : []),
    ...(keepsOf(config.options) ? ['--keep'] : []),
    ...(pinsOf(config.options) ? ['--store-cap-bytes', String(STORE_CAP_BYTES), '--pin-cap-bytes', String(PIN_CAP_BYTES)] : []),
    ...(plan === undefined ? [] : ['--publish', ...(plan.port === undefined ? [] : ['--p2p-port', String(plan.port)]), ...(plan.punch === undefined ? [] : ['--punch-port', String(plan.punch)]), ...(plan.relay === undefined ? [] : ['--relay', plan.relay])]),
    ...(keyedStartOf(config.options) ? keyArguments(config.secret) : []),
    '--db', `${GUEST_DATA_DIR}/${DATABASE_FILE}`,
    '--trace-filter', 'warn'
  ]
}

/**
 * Makes the data directory, and takes away a lock a process left behind. SQLite locks the database with a directory beside it,
 * and the node holds the block store exclusively for its whole run, so a node that ends without closing the store (a quit, the
 * tunnel setting changing under it, a kill) always leaves that directory, after which every start fails with "database is
 * locked". One process at a time uses this directory (the supervisor starts the next only after the last has exited), so a
 * lock found here is stale. The keys file takes its own lock the same way.
 */
export async function prepareDataDir (dataDir: string): Promise<void> {
  // Loaded when asked, so a page that takes the arguments from this file loads no Node module.
  const { mkdir, rm } = await import('node:fs/promises')
  const { join } = await import('node:path')
  await mkdir(dataDir, { recursive: true })
  for (const lock of [LOCK_DIRECTORY, KEYS_LOCK_DIRECTORY]) await rm(join(dataDir, lock), { recursive: true, force: true })
}
