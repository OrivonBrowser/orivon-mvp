// What answers a page's read of a test network. A network has a light client of its own, which starts at the first read of that network and
// sleeps with the host, so a person who never reads one pays nothing for it (each costs about as much memory as the mainnet client). They run
// only while the host was given `ethTestnets`; without it every read of one is answered `unavailable`. A read leaves by the route the page's
// does: a website in a tunnel's profile through that tunnel's own client, any other through the browser's, as a mainnet read does.

import type { CheckpointAsker } from './checkpoint-asker.js'
import { DEFAULT_CCIP_LIMITS, guardedCcipRequest } from './egress.js'
import { fixtureEthSource, offEthSource } from './eth-rpc.js'
import type { EthSource } from './eth-rpc.js'
import { lazyLightClient } from './lazy-light-client.js'
import { lightClientFetch } from './light-client/lane-fetch.js'
import { lightClientPace, paceOn, routeFor } from './pace.js'
import { TESTNETS_OFF_REASON } from './protocol.js'
import type { EthTestNetwork, HostConfig, TunnelRoute } from './protocol.js'
import { pageCcipDeps } from './protocols.js'
import type { HostDeps } from './service.js'
import { tunnelCcipDeps } from './tunnel-protocols.js'

/**
 * The longest wait between two tries of a test network's client that failed to start. Sepolia's consensus server gives a client what it needs for
 * about a minute in every epoch of 6.4 minutes, so tries five minutes apart would find that minute by luck; each try asks for a new checkpoint.
 */
const RETRY_MS = 30_000

function sourceOf (network: EthTestNetwork, tunnel: TunnelRoute | undefined, config: HostConfig, deps: HostDeps, checkpoints: CheckpointAsker): EthSource {
  const testnets = config.ethTestnets
  if (testnets === undefined) return offEthSource(TESTNETS_OFF_REASON)
  const fetch = tunnel === undefined ? deps.fetch : deps.routedFetch(tunnel)
  const endpoint = testnets.fixtureRpcs?.[network]
  if (endpoint !== undefined && deps.fixturesAllowed) return fixtureEthSource(endpoint, fetch)
  const client = testnets.clients[network]
  if (client === undefined) return offEthSource(testnets.off?.[network] ?? `the ${network} light client is not running`)
  const reach = lightClientFetch(client, fetch, deps.localFetch, 'the light client')
  if ('off' in reach) return offEthSource(`the ${network} servers cannot be used: ${reach.off}`)
  const pace = paceOn(routeFor(tunnel !== undefined || config.front !== undefined))
  // The shell stores the checkpoint and shows the state of the mainnet client alone, so a test network's client reports nothing.
  // The checkpoint in the config was fetched when the host started: the client asks for a newer one each time it starts, as its server holds only the latest. A client on a tunnel route has no such ask (the ask carries no route, and main's fetch is not the tunnel's), so it keeps its config's checkpoint.
  const { provider, status } = lazyLightClient(() => deps.startLightClient(client, reach.send, () => {}, tunnel, { ...lightClientPace(pace), startAfterMs: 0, maxRetryMs: RETRY_MS }, tunnel === undefined ? async () => await checkpoints.ask(network) : undefined))
  const ccip = tunnel === undefined ? pageCcipDeps(config, deps) : tunnelCcipDeps(fetch)
  return { provider, status, ccipRequest: async (parameters, signal) => await guardedCcipRequest(parameters, ccip, DEFAULT_CCIP_LIMITS, signal), by: 'helios' }
}

/** The source of a test network on a route, made once for each pair so its client is. */
export function testnetSources (config: HostConfig, deps: HostDeps, checkpoints: CheckpointAsker): (network: EthTestNetwork, tunnel: TunnelRoute | undefined) => EthSource {
  const made = new Map<string, EthSource>()
  return (network, tunnel) => {
    const key = `${tunnel ?? 'direct'}/${network}`
    let source = made.get(key)
    if (source === undefined) {
      source = sourceOf(network, tunnel, config, deps, checkpoints)
      made.set(key, source)
    }
    return source
  }
}
