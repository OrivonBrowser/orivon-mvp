// Gnosis Chain's part of the host's config, built each time the host starts: the servers its light client asks (Orivon's or the person's), the files of its build
// and the hashes they must have, or why there is no client. The client is not started here: the host starts it at the first read of the chain and stops it when
// none has come for a while. It carries no checkpoint (`NO_CHECKPOINT`): the release ships none that would still be good, and the client asks main for a fresh one
// each time it starts (`gnosis-checkpoint.ts`). No `electron` import: where the files are comes in.

import type { PinnedFile } from '../../protocols/local-node/protocol.js'
import { NO_CHECKPOINT } from '../../protocols/verifier-host/checkpoint-protocol.js'
import type { HostConfig } from '../../protocols/verifier-host/protocol.js'
import type { EthServers } from './eth-servers.js'
import type { ArtifactStatus } from './local-node-artifact.js'

export interface GnosisConfigDeps {
  /** Whether the person, or the environment, switched the light client off. */
  readonly switchedOff: boolean
  readonly servers: EthServers
  /** Whether the files of the build are where they should be and are the ones this build pins (`local-node-artifact.ts`). */
  readonly artifact: () => Promise<ArtifactStatus>
  /** The size and hash each file must have. */
  readonly files: readonly PinnedFile[]
}

export const GNOSIS_SWITCHED_OFF = 'the light client is switched off, so Gnosis Chain cannot be read'

export async function gnosisConfig (deps: GnosisConfigDeps): Promise<NonNullable<HostConfig['gnosis']>> {
  if (deps.switchedOff) return { off: GNOSIS_SWITCHED_OFF }
  const found = await deps.artifact()
  if (!found.ok) return { off: found.reason }
  const { servers } = deps
  return {
    client: {
      executionRpcs: servers.executionRpcs,
      consensusRpc: servers.consensusRpc,
      checkpoint: NO_CHECKPOINT,
      network: 'gnosis',
      build: { directory: found.directory, files: deps.files },
      ...(servers.localEndpoints.length > 0 && { localEndpoints: servers.localEndpoints }),
      ...(servers.own.execution || servers.own.consensus ? { ownServers: servers.own } : {})
    }
  }
}
