// The Swarm chunk files and the file of feed floors an earlier build kept in the profile's verifier folder (`swarm-chunk-files.ts` names them): nothing reads or
// writes them now, and what they hold are the verified chunks of the sites visited and the newest index of the feeds they followed, so a person who deletes a site must not keep them.
// The floors are not carried into the reader: they were one map for every site. Every one goes when the package starts (`../index.ts`); a file that cannot be deleted (the system keeps it open) is
// tried again at the next start. No Electron, so a test drives it over a real directory.
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { swarmChunkFilesIn } from './swarm-chunk-files.js'

/**
 * Deletes every Swarm chunk file in `dir`, each database with its `-wal`, `-shm` and `-journal`, and the earlier build's file of feed floors with its temporary copies, and nothing else. Every file is tried before a failure is thrown, so one locked
 * file does not keep the others.
 */
export async function removeSwarmChunkFiles (dir: string): Promise<void> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return
    throw error
  }
  let failure: unknown
  for (const name of swarmChunkFilesIn(names)) {
    try {
      await rm(join(dir, name), { force: true })
    } catch (error) {
      failure ??= error
    }
  }
  if (failure !== undefined) throw failure
}

/** The folder of the profile an earlier build kept them in: the verifier's, beside the files the browser's own verifier keeps there still. */
export const EARLIER_FILES_FOLDER = 'verifier'

/**
 * Deletes what an earlier build kept under `profileFolder`, without waiting: a failure is logged in words, never a path or a name, and the files are tried again at the next start.
 */
export function sweepEarlierSwarmFiles (profileFolder: string): void {
  removeSwarmChunkFiles(join(profileFolder, EARLIER_FILES_FOLDER)).catch((error: unknown) => { console.error('[swarm] the chunk files and the list of followed feeds an earlier version kept could not be deleted:', error) })
}
