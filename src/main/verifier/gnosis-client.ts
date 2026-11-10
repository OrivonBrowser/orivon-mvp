// Where the files of Gnosis Chain's light client are on this computer, and whether they are the ones this build pins. The build is Orivon's own Helios,
// shipped beside the Swarm node's files and read by the verifier host, which hashes every file again as it loads it. Tied to Electron through `app`.

import { app } from 'electron'
import type { NodeIdentity } from '../../protocols/local-node/kind.js'
import manifest from '../../../resources/gnosis-light-client/gnosis-light-client.json'
import { locateArtifact } from './local-node-artifact.js'
import type { ArtifactStatus, LocalNodeManifest } from './local-node-artifact.js'

/** The folder of `resources/` and the manifest's name; `ORIVON_GNOSIS_LIGHT_CLIENT_DIR` names a local build to use instead. */
export const GNOSIS_CLIENT_IDENTITY: NodeIdentity = { name: 'gnosis-light-client', noun: 'Gnosis Chain light client' }

const MANIFEST: LocalNodeManifest = manifest

/** The size and SHA-256 of each file the client runs. */
export const gnosisClientFiles = MANIFEST.files

export async function locateGnosisClient (): Promise<ArtifactStatus> {
  return await locateArtifact({ env: process.env, packaged: app.isPackaged, resourcesPath: process.resourcesPath, sourceRoot: app.getAppPath() }, MANIFEST, GNOSIS_CLIENT_IDENTITY)
}
