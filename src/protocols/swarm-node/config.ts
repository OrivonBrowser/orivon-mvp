// The node's YAML and arguments, from the API port, the data directory and the secret main hands over. The key's password reaches the node
// as an argument, which lives in the WebAssembly instance only: neither the YAML nor any other file of the data directory holds it.

import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { GUEST_DATA_DIR } from '../local-node/kind.js'
import type { LocalNodeConfig, NodeSecret } from '../local-node/protocol.js'
import { SESSION_DIR, prepareKey } from './node-key.js'

export const CONFIG_FILE = 'swarm-node.yaml'

export const PROGRAM_NAME = 'swarm-node'

/**
 * Peers the node keeps. Each peer serves a light node only a few chunks a second on credit, so the peer count bounds
 * how fast a file arrives: with the same read-ahead, 250 loaded the WebTorrent page in 24 to 26 s where the node's own
 * 100 took 30, and only with 250 did reading further ahead (`../swarm/joiner.ts`) help. It costs about 45 MB and a tenth
 * of a core more while the node sits idle. The node dials past this number to balance its neighbourhood, which can reach
 * `node-net.ts`'s 300 sockets: a dial past them is refused, and the node counts it as a failed one.
 */
export const TARGET_PEERS = 250

/**
 * Stands where a Gnosis Chain RPC address goes. The node's chain client has no HTTP client here and answers through the browser's one import,
 * so the address is never connected to: it is only the sign that a chain is configured, which turns on the node's light mode (a wallet, stamps).
 * `.invalid` never resolves, so a build that did dial it would fail at once.
 */
export const CHAIN_ENDPOINT_PLACEHOLDER = 'https://chain.orivon.invalid/'

/** Whether the YAML the node is given sets a chain: what a report states, read from the text the node reads. */
export function chainConfigured (): boolean {
  return nodeYaml(1, true).split('\n').some((line) => /^blockchain-rpc-endpoint: \S/.test(line))
}

/** Where the component sees the folder the node keeps its identity and the state tied to it in: the data directory, or `session/` in it for a run whose key dies with the run. */
export function identityDirectory (kept: boolean): string {
  return kept ? GUEST_DATA_DIR : `${GUEST_DATA_DIR}/${SESSION_DIR}`
}

function passwordOf (secret: NodeSecret): string {
  if (!/^[0-9a-f]{16,}$/.test(secret.value)) throw new RangeError('the key password is not a generated one')
  return secret.value
}

/** What this process made for itself when a start was handed no secret: it keeps nothing, and the one process runs one node, so the arguments and the key agree. */
let own: NodeSecret | undefined

function runSecret (secret: NodeSecret | undefined): NodeSecret {
  own ??= { value: randomBytes(24).toString('hex'), kept: false }
  return secret ?? own
}

/**
 * `argv[0]` is the program name; the node reads its config from the data directory and opens no control socket.
 *
 * Each option below is one of the node's own, read from the fork's `crates/antd/src/main.rs`, and says what it keeps the node from doing by itself:
 * - `--no-auto-chequebook`: no chequebook is deployed or topped up on a transaction the node signs and sends (it would be, once the wallet held xDAI and xBZZ).
 * - `--gnosis-logs-rpc-url=` (empty): the scan of the wallet's xBZZ transfer history, which asks for tens of thousands of log windows, never starts.
 * - `--no-resume-uploads`: an upload job found on disk is not started again by itself.
 * - `--no-disk-cache`: no chunk database (the component cannot open one), so a pin has nowhere to be kept.
 * - `--no-control-socket`: no other way to command the node than its loopback API.
 * `--password` opens the key's keystore. The node reads its other signing options (`--chequebook`, `--swap-key`, `--postage-batch`, `--postage-owner-key`)
 * and the same ones from environment variables, and is given none: it has no environment (`service.ts`).
 */
export function nodeArguments (config: Pick<LocalNodeConfig, 'secret'>): string[] {
  const secret = runSecret(config.secret)
  return [
    PROGRAM_NAME,
    `--config=${GUEST_DATA_DIR}/${CONFIG_FILE}`,
    `--password=${passwordOf(secret)}`,
    '--no-control-socket',
    '--no-disk-cache',
    '--no-auto-chequebook',
    '--no-resume-uploads',
    '--gnosis-logs-rpc-url=',
    `--target-peers=${String(TARGET_PEERS)}`,
    ...(secret.kept ? [] : [`--peers-file=${GUEST_DATA_DIR}/peers.json`])
  ]
}

/** A light node on mainnet that pays no one and stakes nothing, with a chain configured. `kept`: whether its identity lives in the data directory or only for this run. */
export function nodeYaml (apiPort: number, kept: boolean): string {
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65_535) throw new RangeError('the API port is not a port')
  return [
    `api-addr: 127.0.0.1:${String(apiPort)}`,
    'mainnet: true',
    // Read by the node: no SWAP cheque is signed for a peer, whatever the wallet holds (the node's default is on).
    'swap-enable: false',
    `blockchain-rpc-endpoint: ${CHAIN_ENDPOINT_PLACEHOLDER}`,
    `data-dir: ${identityDirectory(kept)}`,
    // Not read by this node today, and written so that a build that models them stays a read-only light node.
    'full-node: false',
    'storage-incentives-enable: false',
    'skip-postage-snapshot: true',
    ''
  ].join('\n')
}

/** Makes the data directory, the node's key (`node-key.ts`) and the YAML for this run's port. */
export async function prepareDataDir (dataDir: string, apiPort: number, secret?: NodeSecret): Promise<void> {
  const given = runSecret(secret)
  passwordOf(given)
  await mkdir(dataDir, { recursive: true })
  await prepareKey(dataDir, given)
  await writeFile(join(dataDir, CONFIG_FILE), nodeYaml(apiPort, given.kept), { mode: 0o600 })
}
