// What the page says of its light clients to the browser (`orivonIntegration.condition`, standing): while a client has failed to start, the package's row reads failing at once, in
// the client's own reason, and it reads well again when that client has synced or been given back. One matter covers every network, so the page holds one of the integration's
// four ids for its clients. A client that tries again begins each try as `syncing` and may fail the same way: the row keeps failing between the tries, and says the reason once.
import type { LightClientState } from '../../../protocols/verifier-host/protocol.js'
import type { HeliosNetwork } from './checkpoints.js'

export const CLIENT_CONDITION = 'client'

/** The order the failures are told in: Ethereum's first, since the person's reads are Ethereum's. */
const ORDER: readonly HeliosNetwork[] = ['mainnet', 'gnosis', 'sepolia', 'hoodi']
const NAMES: Readonly<Record<Exclude<HeliosNetwork, 'mainnet'>, string>> = { gnosis: 'Gnosis Chain', sepolia: 'Sepolia', hoodi: 'Hoodi' }

const wordsOf = (network: HeliosNetwork, reason: string): string => network === 'mainnet' ? `it could not start: ${reason}` : `its ${NAMES[network]} client could not start: ${reason}`

/**
 * The function each network's source calls with the state its client reports. `say` is called with the words of the first failed client, or with none when no client is failing, and
 * only when they change.
 */
export function createClientCondition (say: (words: string | undefined) => void): (network: HeliosNetwork) => (state: LightClientState) => void {
  const failed = new Map<HeliosNetwork, string>()
  let said: string | undefined

  const tell = (): void => {
    const first = ORDER.find((network) => failed.has(network))
    const words = first === undefined ? undefined : wordsOf(first, failed.get(first) as string)
    if (words === said) return
    said = words
    say(words)
  }

  return (network) => (state) => {
    switch (state.state) {
      case 'failed': failed.set(network, state.reason); break
      case 'synced': case 'off': failed.delete(network); break
      case 'starting': case 'syncing': return
    }
    tell()
  }
}
