// What an integration that reaches the network may declare about the servers it reaches (`net` on a network node, a tunnel, data gathering
// and a protocol): the grammar of a server, the bounds of the list, the id of the grant each need becomes, and how far a declaration reaches
// (with no list, any public server; with one, only the servers it names). One place, read by the manifest reader, the install question,
// Settings, the record of what was accepted and the broker's net path, so none can spell a server another way.
import type { Integration, IntegrationNet } from '../contracts/index.js'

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

/** How far an integration's sockets reach by its declaration: `any` public server (no `net`), only the `named` ones, or `none` (an empty `net`). */
export type NetReach = 'any' | 'named' | 'none'

/** The reach a declaration's `net` gives: absent is every public server the egress rule allows; a list narrows it to the servers it names. */
export function reachOf (net: readonly unknown[] | undefined): NetReach {
  return net === undefined ? 'any' : net.length === 0 ? 'none' : 'named'
}

/** The `net` a declaration lists, or undefined when it lists none or its type opens no connections of its own. */
export function declaredNet (declaration: Integration): readonly IntegrationNet[] | undefined {
  switch (declaration.type) {
    case 'network-node': case 'tunnel': case 'data-gathering': case 'protocol': return declaration.net
    default: return undefined
  }
}

/** The server a grant id names, or undefined when the id is not a net need's. */
export function serverOfNetGrant (id: string): string | undefined {
  if (!id.startsWith(NET_GRANT_PREFIX)) return undefined
  const server = id.slice(NET_GRANT_PREFIX.length)
  return parseNetServer(server) === undefined ? undefined : server
}
