// What a protocol integration may declare about the servers it reaches (`ProtocolIntegration.net`): the grammar of a server, the bounds
// of the list, and the id of the grant each need becomes. One place, read by the manifest reader, the install question, Settings, the
// record of what was accepted and the broker's net path, so none can spell a server another way.

/** The most needs one declaration lists. */
export const MAX_NET_NEEDS = 8

/** The longest server, so that `net:<server>` fits the 128 characters a grant is named in. */
export const MAX_NET_SERVER = 120

/** The longest `why` of a need. */
export const MAX_NET_WHY = 160

/** The id of a grant that is one declared server, as the grants of `hid` and `background` have an id of their own. */
export const NET_GRANT_PREFIX = 'net:'

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
/** Two or more labels, the last not all digits (so no address), a colon and a port without a leading zero. */
const SERVER = new RegExp(`^((?:${LABEL}\\.)+(?!\\d+:)${LABEL}):([1-9][0-9]{0,4})$`)
const MAX_PORT = 65535

/** The host and port of `server` when it is a name this browser can hold a grant to, or undefined. */
export function parseNetServer (server: string): { readonly host: string, readonly port: number } | undefined {
  if (server.length > MAX_NET_SERVER) return undefined
  const match = SERVER.exec(server)
  const host = match?.[1]
  const port = Number(match?.[2])
  if (host === undefined || !Number.isInteger(port) || port > MAX_PORT) return undefined
  return { host, port }
}

export const netGrantId = (server: string): string => `${NET_GRANT_PREFIX}${server}`

/** The server a grant id names, or undefined when the id is not a net need's. */
export function serverOfNetGrant (id: string): string | undefined {
  if (!id.startsWith(NET_GRANT_PREFIX)) return undefined
  const server = id.slice(NET_GRANT_PREFIX.length)
  return parseNetServer(server) === undefined ? undefined : server
}
