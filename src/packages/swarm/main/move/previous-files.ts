// What an earlier version's Swarm node left in its data folder, sorted into what the move carries and what it does not. The node keeps in that folder its keystore, the
// stamp counters of each batch the person bought (`postage/`), its chequebook and cheque ledgers, and files it rebuilds on its own: the chunk cache (which the node
// has not opened since it started with `--no-disk-cache`), the upload jobs it no longer resumes, the peer list, the YAML written again at every start, and the lock and
// socket of a process. The rebuilt ones are left out and removed with the rest once the page holds the carried ones; a key the node wrote in plain hex, and a plain password file, are never carried
// (`previous-key.ts` makes a keystore of the key), and a keystore the password did not open, set aside under another name, is kept where it is. No Electron.

import { lstat, readdir, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { MAX_OFFERED_FILES } from '../../../../integrations/host-offer-wire.js'
import type { OfferedFile } from '../../../../integrations/host-offer-wire.js'
import { KEYS_DIR, KEYSTORE_FILE, PLAIN_KEY_FILES } from '../../../../protocols/swarm-node/key-files.js'

/** The most the move carries: the page holds every file in memory while the node runs, so a folder past this is not one the node's own state makes. */
export const MAX_CARRIED_BYTES = 64 * 1024 * 1024

/** A reason the move cannot go on, in words a report may keep. */
export class Refused extends Error {
  constructor (readonly why: string) {
    super(why)
    this.name = 'Refused'
  }
}

/** Names at the top of the folder that the node rebuilds, or that belong to one process: not carried, and removed once the move is done. */
const REBUILT: ReadonlySet<string> = new Set(['swarm-node.yaml', 'peers.json', 'antd.lock', 'antd.sock', 'uploads', 'imports', 'session'])
const isChunkCache = (name: string): boolean => name === 'chunks.sqlite' || name.startsWith('chunks.sqlite-')

/** A plain file a still earlier version kept the key's password in: never carried (the password is sealed instead), and removed with the rest. */
export const PLAIN_PASSWORD_FILE = 'swarm-node.password'

/** A keystore the password did not open, which the node renamed with a suffix: kept, never carried and never removed. */
const isSetAside = (path: string): boolean => path.startsWith(`${KEYS_DIR}/${KEYSTORE_FILE}.unopened`)

const isRebuilt = (path: string): boolean => !path.includes('/') && (REBUILT.has(path) || isChunkCache(path))
const isPlainKey = (path: string): boolean => (PLAIN_KEY_FILES as readonly string[]).includes(path)
const isPlainPassword = (path: string): boolean => path === PLAIN_PASSWORD_FILE

export const exists = async (path: string): Promise<boolean> => await lstat(path).then(() => true, () => false)

/** Whether a key the node wrote in plain hex has a file in the folder, valid or not. */
export async function plainKeyFilesIn (root: string): Promise<boolean> {
  for (const name of PLAIN_KEY_FILES) if (await exists(join(root, name))) return true
  return false
}

/** The files under `root` the move carries, relative and with `/` between segments. A link or anything but a file or a folder refuses the move. */
export async function carriedFiles (root: string): Promise<OfferedFile[]> {
  const found: OfferedFile[] = []
  let bytes = 0
  const walk = async (prefix: string): Promise<void> => {
    for (const entry of await readdir(prefix === '' ? root : join(root, ...prefix.split('/')), { withFileTypes: true })) {
      const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      if (isRebuilt(path) || isPlainKey(path) || isPlainPassword(path) || isSetAside(path)) continue
      if (entry.isDirectory()) {
        if (!entry.name.endsWith('.lock')) await walk(path)
      } else if (entry.isFile()) {
        const size = (await lstat(join(root, ...path.split('/')))).size
        bytes += size
        found.push({ path, size })
        if (found.length > MAX_OFFERED_FILES) throw new Refused('too-many-files')
        if (bytes > MAX_CARRIED_BYTES) throw new Refused('too-large')
      } else {
        throw new Refused('unusual-file')
      }
    }
  }
  await walk('')
  return found
}

/**
 * Removes what the page holds and what the node rebuilds, then every folder that is left empty, the folder itself last. Files the move does not carry and does not know to be rebuilt
 * (a set-aside keystore, a plain key that is not the carried one, anything else) stay, and so does the folder around them. `plainKeys` says whether the plain key files go too.
 */
export async function removeCarried (root: string, plainKeys: boolean): Promise<void> {
  if (!(await exists(root))) return
  for (const file of await carriedFiles(root)) await rm(join(root, ...file.path.split('/')), { force: true })
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (isRebuilt(entry.name) || isPlainPassword(entry.name) || (plainKeys && isPlainKey(entry.name))) await rm(join(root, entry.name), { recursive: true, force: true })
  }
  await pruneEmpty(root)
}

/** Removes `directory` and every folder under it that holds nothing; false when something is left. */
async function pruneEmpty (directory: string): Promise<boolean> {
  let left = 0
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && await pruneEmpty(join(directory, entry.name))) continue
    left += 1
  }
  if (left > 0) return false
  await rmdir(directory)
  return true
}
