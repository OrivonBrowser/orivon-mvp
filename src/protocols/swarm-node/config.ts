// The node's YAML and arguments, from the API port and the data directory.
// The password only protects the node's key file on disk: it is generated
// once, kept beside it, and never leaves the machine.

import { randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { GUEST_DATA_DIR } from '../local-node/kind.js'

export const CONFIG_FILE = 'swarm-node.yaml'
export const PASSWORD_FILE = 'swarm-node.password'
/** The keys the node makes on its first start. */
export const IDENTITY_FILE = 'identity.json'

export const PROGRAM_NAME = 'swarm-node'

/**
 * Peers the node keeps: its own default, pinned here. Compiled to WebAssembly the node has one thread, and asked for 250
 * it spent it opening thousands of connections that peers reset, so a site's chunks were not answered in time. Asked for
 * fewer, a large file arrives more slowly, since each peer serves a light node only a few chunks a second on credit.
 */
export const TARGET_PEERS = 100

/** `argv[0]` is the program name; the node reads its config from the data directory and opens no control socket. */
export function nodeArguments (): string[] {
  return [PROGRAM_NAME, `--config=${GUEST_DATA_DIR}/${CONFIG_FILE}`, '--no-control-socket', '--no-disk-cache', `--target-peers=${String(TARGET_PEERS)}`]
}

/** A light node on mainnet: no postage snapshot, no swap, no storage incentives. */
export function nodeYaml (apiPort: number, password: string): string {
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65_535) throw new RangeError('the API port is not a port')
  if (!/^[0-9a-f]{16,}$/.test(password)) throw new RangeError('the password is not a generated one')
  return [
    `api-addr: 127.0.0.1:${String(apiPort)}`,
    'mainnet: true',
    'full-node: false',
    'swap-enable: false',
    'storage-incentives-enable: false',
    'skip-postage-snapshot: true',
    `data-dir: ${GUEST_DATA_DIR}`,
    `password: ${password}`,
    ''
  ].join('\n')
}

async function storedPassword (dataDir: string): Promise<string> {
  const file = join(dataDir, PASSWORD_FILE)
  try {
    const stored = (await readFile(file, 'utf8')).trim()
    if (/^[0-9a-f]{16,}$/.test(stored)) return stored
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const made = randomBytes(24).toString('hex')
  await writeFile(file, `${made}\n`, { mode: 0o600 })
  await chmod(file, 0o600).catch(() => {})
  return made
}

/**
 * A power cut can leave the node's keys empty or half written, and it then refuses every start. A light node's keys hold
 * nothing of the person's, so such a file is moved aside and the node makes new ones.
 */
async function setAsideDamagedIdentity (dataDir: string): Promise<void> {
  const file = join(dataDir, IDENTITY_FILE)
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch {
    // Missing, or held for now: the node says so itself.
    return
  }
  try {
    const keys = JSON.parse(text) as Record<string, unknown> | null
    if (['signing_key', 'overlay_nonce', 'libp2p_keypair'].every((name) => typeof keys?.[name] === 'string')) return
  } catch {
    // Not JSON: damaged.
  }
  console.warn(`[swarm-node] ${IDENTITY_FILE} is damaged; it is kept as ${IDENTITY_FILE}.damaged and made again`)
  await rename(file, `${file}.damaged`).catch((error: unknown) => { console.warn('[swarm-node] it could not be moved:', error) })
}

/** Makes the data directory, the password if it has none, and the YAML for this run's port. */
export async function prepareDataDir (dataDir: string, apiPort: number): Promise<void> {
  await mkdir(dataDir, { recursive: true })
  await setAsideDamagedIdentity(dataDir)
  const password = await storedPassword(dataDir)
  // Whole or not at all, over a file that is read-only too.
  writeFileAtomic(join(dataDir, CONFIG_FILE), nodeYaml(apiPort, password), 0o600)
}
