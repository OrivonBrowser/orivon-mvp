// What the page says of its light clients to the browser (`orivonIntegration.condition`, standing): while a client has failed to start, the package's row reads failing at once, in
// the client's own reason, and it reads well again when that client has synced or been given back. One matter covers every network, so the page holds one of the integration's
// four ids for its clients. A client that tries again begins each try as `syncing` and may fail the same way: the row keeps failing between the tries, and says the reason once.
// While Ethereum's client works from an older block, since only a fallback beacon server answers, the same matter says how old that block is, unless a client has failed.
import type { LightClientState } from './light-client/protocol.js'
import type { HeliosNetwork } from './checkpoints.js'

export const CLIENT_CONDITION = 'client'

/** The order the failures are told in: Ethereum's first, since the person's reads are Ethereum's. */
const ORDER: readonly HeliosNetwork[] = ['mainnet', 'gnosis', 'sepolia', 'hoodi']
const NAMES: Readonly<Record<Exclude<HeliosNetwork, 'mainnet'>, string>> = { gnosis: 'Gnosis Chain', sepolia: 'Sepolia', hoodi: 'Hoodi' }

const wordsOf = (network: HeliosNetwork, reason: string): string => network === 'mainnet' ? `it could not start: ${reason}` : `its ${NAMES[network]} client could not start: ${reason}`

/** Under the 80 characters a row shows. */
const olderWords = (minutes: number): string => `it reads names from a block ${String(minutes)} minute${minutes === 1 ? '' : 's'} old: the first beacon server fails`

/**
 * The function each network's source calls with the state its client reports. `say` is called with the words of the first failed client, or else of an older block names are read from, or with none when neither is so, and
 * only when they change.
 */
export function createClientCondition (say: (words: string | undefined) => void): (network: HeliosNetwork) => (state: LightClientState) => void {
  const failed = new Map<HeliosNetwork, string>()
  let older: number | undefined
  let said: string | undefined

  const tell = (): void => {
    const first = ORDER.find((network) => failed.has(network))
    const words = first === undefined ? (older === undefined ? undefined : olderWords(older)) : wordsOf(first, failed.get(first) as string)
    if (words === said) return
    said = words
    say(words)
  }

  return (network) => (state) => {
    if (network === 'mainnet') older = state.state === 'synced' ? state.olderHeadMinutes : undefined
    switch (state.state) {
      case 'failed': failed.set(network, state.reason); break
      case 'synced': case 'off': failed.delete(network); break
      case 'starting': case 'syncing': break
    }
    tell()
  }
}
