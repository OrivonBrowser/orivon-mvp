import { describe, expect, it, vi } from 'vitest'
import type { PinnedFile } from '../../../protocols/local-node/protocol.js'
import { NO_CHECKPOINT } from '../../../protocols/verifier-host/checkpoint-protocol.js'
import { effectiveGnosisServers } from '../eth-servers.js'
import { GNOSIS_SWITCHED_OFF, gnosisConfig } from '../gnosis-config.js'
import type { ArtifactStatus } from '../local-node-artifact.js'

const FILES: readonly PinnedFile[] = [{ name: 'index.js', bytes: 3, sha256: 'ab'.repeat(32) }]
const ORIVONS = effectiveGnosisServers({ choice: 'orivon', rpcs: '', beacon: '' })
const FOUND: ArtifactStatus = { ok: true, directory: '/resources/gnosis-light-client' } as ArtifactStatus
const MISSING = { ok: false, reason: 'the Gnosis Chain light client is not in this build' } as ArtifactStatus

describe('the part of the host\'s config that Gnosis Chain\'s light client has', () => {
  it('says the light client is switched off, and looks for no file', async () => {
    const artifact = vi.fn(async () => FOUND)
    expect(await gnosisConfig({ switchedOff: true, servers: ORIVONS, artifact, files: FILES })).toEqual({ off: GNOSIS_SWITCHED_OFF })
    expect(artifact).not.toHaveBeenCalled()
  })

  it('says why the files cannot be used, and gives the host no client', async () => {
    expect(await gnosisConfig({ switchedOff: false, servers: ORIVONS, artifact: async () => MISSING, files: FILES })).toEqual({ off: 'the Gnosis Chain light client is not in this build' })
  })

  it('gives the client Orivon\'s servers, the files and their hashes, and no checkpoint, because one that would still be good cannot ship', async () => {
    const config = await gnosisConfig({ switchedOff: false, servers: ORIVONS, artifact: async () => FOUND, files: FILES })
    expect(config).toEqual({
      client: {
        executionRpcs: ORIVONS.executionRpcs,
        consensusRpc: ORIVONS.consensusRpc,
        checkpoint: NO_CHECKPOINT,
        network: 'gnosis',
        build: { directory: '/resources/gnosis-light-client', files: FILES }
      }
    })
  })

  it('carries the servers the person named, and says which are theirs, so a failure is put on them', async () => {
    const servers = effectiveGnosisServers({ choice: 'custom', rpcs: 'http://127.0.0.1:8545\nhttps://own.example/KEY', beacon: 'http://127.0.0.1:5052' })
    const config = await gnosisConfig({ switchedOff: false, servers, artifact: async () => FOUND, files: FILES })
    expect(config.client).toMatchObject({
      executionRpcs: ['http://127.0.0.1:8545', 'https://own.example/KEY'],
      consensusRpc: 'http://127.0.0.1:5052',
      localEndpoints: ['http://127.0.0.1:8545', 'http://127.0.0.1:5052'],
      ownServers: { execution: true, consensus: true }
    })
  })

  it('leaves out what the person did not name', async () => {
    const { client } = await gnosisConfig({ switchedOff: false, servers: ORIVONS, artifact: async () => FOUND, files: FILES })
    expect(client).not.toHaveProperty('ownServers')
    expect(client).not.toHaveProperty('localEndpoints')
  })
})
