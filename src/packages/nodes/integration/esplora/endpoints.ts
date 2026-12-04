// The Esplora servers a Bitcoin read asks, in the order it asks them. Data only.

/** Asked first. */
export const ESPLORA_PRIMARY = 'https://mempool.space/api'
/** Asked when the first could not answer a read. */
export const ESPLORA_FALLBACK = 'https://blockstream.info/api'

export const ESPLORA_ENDPOINTS: readonly string[] = [ESPLORA_PRIMARY, ESPLORA_FALLBACK]

/** The servers, as the `host:port` the declaration names them, which is what the broker holds the node to. */
export const ESPLORA_SERVERS: readonly string[] = ESPLORA_ENDPOINTS.map((endpoint) => `${new URL(endpoint).hostname}:443`)
