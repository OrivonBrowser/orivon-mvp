// What an installed integration's endpoint source is to the host: the server it loads a row of the load order through. Part of the host's protocol (`protocol.ts` re-exports it).

/** The most sources installed integrations may bring that the host loads through, and the longest name one is shown under. */
export const MAX_ENDPOINT_SOURCES = 32
export const MAX_ENDPOINT_SOURCE_NAME = 80

/**
 * A source an installed integration brought that the host loads through by asking a server: a trustless IPFS gateway (`ipfs`) or a Bee API (`bzz`),
 * the `endpoint` its declaration names. The host checks every block and chunk it gets, so the server is trusted for availability only
 * (`endpoint-sources.ts`).
 */
export interface EndpointSource {
  /** The row of the load order it is: the registry's id for it (`<origin>#<declarationId>`, and `@<record type>` when its declaration lists several). Any id the load order accepts fits `MAX_SOURCE_ID`, since a reply names the row. */
  readonly row: string
  readonly record: 'ipfs' | 'bzz'
  /** An `https:` origin; the host checks it again before every request (`endpoint-fence.ts`). */
  readonly endpoint: string
  /** The name the person reads for the row, from the declaration. */
  readonly name: string
}
