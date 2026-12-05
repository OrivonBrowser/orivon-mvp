// The node's data directory on this computer, made for a run: its key (`node-key.ts`) and the YAML for the run's port. Node's files, so a page, which takes the YAML from `config.ts` and
// writes it to its own storage, never loads this.

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { NodeSecret } from '../../../protocols/local-node/protocol.js'
import { CONFIG_FILE, nodeYaml, passwordOf, runSecret } from './config.js'
import { prepareKey } from '../../../protocols/swarm-node/node-key.js'

/** Makes the data directory, the node's key (`node-key.ts`) and the YAML for this run's port. */
export async function prepareDataDir (dataDir: string, apiPort: number, secret?: NodeSecret): Promise<void> {
  const given = runSecret(secret)
  passwordOf(given)
  await mkdir(dataDir, { recursive: true })
  await prepareKey(dataDir, given)
  await writeFile(join(dataDir, CONFIG_FILE), nodeYaml(apiPort, given.kept), { mode: 0o600 })
}
