// What answers a page's read of Gnosis Chain: a light client of Orivon's own build of Helios, started by the first read and stopped again once no read has come for
// `GNOSIS_IDLE_MS` (protocol.ts), because it asks a server every five second slot for as long as it runs (about 63 MB an hour, an estimate), and a person who is not reading the
// chain should not pay for that. The first read waits for it to sync, within the read's own deadline, instead of failing, and is answered with the reason at once when the start fails. It reaches the network only as the Ethereum light
// client does, through the lane of its own, and starts from the checkpoint main fetches each time it starts, since no release can ship one that lasts (`chain-params.ts`).

import { ResolutionError } from '../resolution/records.js'
import type { CheckpointAsker } from './checkpoint-asker.js'
import { offEthSource } from './eth-rpc.js'
import type { EthSource } from './eth-rpc.js'
import { lightClientFetch } from './light-client/lane-fetch.js'
import { GNOSIS_IDLE_MS, GNOSIS_OFF_REASON } from './protocol.js'
import { DIRECT_LIGHT_CLIENT_PACE } from './pace.js'
import type { HostConfig, LightClientState, TunnelRoute } from './protocol.js'
import type { HostDeps, LightClient } from './service.js'

/** How long a read waits for the client to sync when it has to start it: the checkpoint is fetched first (ten seconds at the most), then the sync takes a few. */
export const GNOSIS_SYNC_WAIT_MS = 20_000

/** The longest wait between two tries of a client that failed to start. */
const RETRY_MS = 30_000

/** What a read of Gnosis Chain from a website in a tunnel's profile is answered: its client could not fetch its checkpoint through the tunnel. */
export const GNOSIS_TUNNEL_REASON = 'Gnosis Chain is read outside a tunnel only: its light client cannot fetch the checkpoint it starts from through one'

type GnosisConfig = NonNullable<HostConfig['gnosis']>

/** The client, an idle timer and the count of reads under way: all that decides when it starts and stops. */
function lazyClient (gnosis: GnosisConfig, deps: HostDeps, checkpoints: CheckpointAsker): EthSource | undefined {
  const config = gnosis.client
  if (config === undefined) return undefined
  const reach = lightClientFetch(config, deps.fetch, deps.localFetch, 'the Gnosis Chain light client')
  if ('off' in reach) return offEthSource(`the Gnosis Chain servers cannot be used: ${reach.off}`)
  let running: LightClient | undefined
  let reading = 0
  let idle: ReturnType<typeof setTimeout> | undefined
  const tell = (status: LightClientState): void => { deps.post({ type: 'gnosis-status', status }) }

  const leave = async (): Promise<void> => {
    const old = running
    running = undefined
    tell({ state: 'off' })
    await old?.stop?.()
  }
  const sleepAfterIdle = (): void => {
    clearTimeout(idle)
    idle = setTimeout(() => {
      if (reading > 0) sleepAfterIdle()
      else leave().catch(() => {})
    }, GNOSIS_IDLE_MS)
    idle.unref()
  }
  const start = (): LightClient => deps.startLightClient(
    config,
    reach.send,
    (message) => { if (message.type === 'status') tell(message.status) },
    undefined,
    { ...DIRECT_LIGHT_CLIENT_PACE, syncWaitMs: GNOSIS_SYNC_WAIT_MS, startAfterMs: 0, maxRetryMs: RETRY_MS, releaseOnFailure: true },
    async () => await checkpoints.ask('gnosis')
  )

  return {
    provider: {
      request: async (args) => {
        clearTimeout(idle)
        reading += 1
        try {
          running ??= start()
          return await running.provider.request(args)
        } finally {
          reading -= 1
          sleepAfterIdle()
        }
      }
    },
    status: () => running?.status() ?? { state: 'off' },
    // Gnosis Chain has no offchain lookup: a call is told not to follow one (`ccipRead` false), and answers its revert data.
    ccipRequest: async () => { throw new ResolutionError('unavailable', 'Gnosis Chain follows no offchain lookup') },
    by: 'helios'
  }
}

/** The source that answers a read of Gnosis Chain on a route: one for the host, made at the first read and kept, so its client is. Only the direct route has one. */
export function gnosisSources (config: HostConfig, deps: HostDeps, checkpoints: CheckpointAsker): (tunnel: TunnelRoute | undefined) => EthSource {
  let direct: EthSource | undefined
  return (tunnel) => {
    if (tunnel !== undefined) return offEthSource(GNOSIS_TUNNEL_REASON)
    const gnosis = config.gnosis
    if (gnosis === undefined) return offEthSource(GNOSIS_OFF_REASON)
    direct ??= lazyClient(gnosis, deps, checkpoints) ?? offEthSource(gnosis.off ?? GNOSIS_OFF_REASON)
    return direct
  }
}
