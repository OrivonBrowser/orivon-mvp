// What the browser keeps, between runs, of the node the person named: where it listens when that is this computer or a home network, and whether the person chose it. The node's page keeps the node
// itself (its address, its choice, its token), and tells the browser a view of it when it has loaded; this is the browser's own copy of the two facts it acts on before the page has spoken. The gate that
// keeps every page away from the node is armed from the place at start, and the older codes' feeds read the choice, so a restart never leaves a window in which a page may time the node or a feed
// goes to the browser's node. The file holds a host, a port and the word `own` or `builtin`: never a token, never a path. A private session keeps none, and a file that is missing, unreadable or
// foreign reads as no node. Before this file exists, the setting file an earlier version kept in the profile (still there until the node's page has carried it in) is read in its place, so the first run
// after the update is covered too. Tied to Electron only through the folder it is given.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import type { OwnNodePlace } from '../../../main/sessions/own-node-place.js'
import { OWN_NODE_FILE } from '../integration/declaration.js'
import { parseNodeAddress } from '../publisher/own-node/address.js'
import type { NodeKind } from '../publisher/ports.js'

/** What is remembered: the person's choice, and where the node they named listens (undefined for none, or for a node on the internet, which is an ordinary website to a page). */
export interface RememberedOwnNode {
  readonly chosen: NodeKind
  readonly place: OwnNodePlace | undefined
}

export interface OwnNodeMemory {
  readonly read: () => RememberedOwnNode
  /** Keeps `next` for the next run. Never throws: a file that cannot be written leaves what is kept in memory for this run and says so. */
  readonly write: (next: RememberedOwnNode) => void
}

export const NO_REMEMBERED_NODE: RememberedOwnNode = { chosen: 'builtin', place: undefined }

/** The file beside the profile's other Swarm files. */
export const OWN_NODE_MEMORY_FILE = 'swarm-own-node-place.json'
const FILE_VERSION = 1
const MAX_HOST_CHARS = 255

export const sameRemembered = (a: RememberedOwnNode, b: RememberedOwnNode): boolean =>
  a.chosen === b.chosen && a.place?.host === b.place?.host && a.place?.port === b.place?.port

/** Where the node at `url` listens: the address's host and port, the scheme's own port when it names none. */
export function placeOfUrl (url: string): OwnNodePlace | undefined {
  try {
    const parsed = new URL(url)
    return { host: parsed.hostname, port: parsed.port === '' ? (parsed.protocol === 'https:' ? 443 : 80) : Number(parsed.port) }
  } catch {
    return undefined
  }
}

/** What an earlier version's setting file says: its choice, and where its node listens when that is this computer or a home network. */
function parseEarlier (text: string): RememberedOwnNode {
  const parsed = JSON.parse(text) as { version?: unknown, chosen?: unknown, url?: unknown } | null
  if (typeof parsed !== 'object' || parsed === null || parsed.version !== FILE_VERSION || typeof parsed.url !== 'string') return NO_REMEMBERED_NODE
  const address = parseNodeAddress(parsed.url)
  return { chosen: parsed.chosen === 'own' ? 'own' : 'builtin', place: address.ok && address.road === 'local' ? placeOfUrl(address.url) : undefined }
}

function parse (text: string): RememberedOwnNode {
  const parsed = JSON.parse(text) as { version?: unknown, chosen?: unknown, host?: unknown, port?: unknown } | null
  if (typeof parsed !== 'object' || parsed === null || parsed.version !== FILE_VERSION) return NO_REMEMBERED_NODE
  const chosen: NodeKind = parsed.chosen === 'own' ? 'own' : 'builtin'
  const { host, port } = parsed
  if (typeof host !== 'string' || host === '' || host.length > MAX_HOST_CHARS || typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return { chosen, place: undefined }
  return { chosen, place: { host, port } }
}

/** What is remembered in `folder`: a missing file reads as what an earlier version's setting file says, and an unreadable or foreign one as no node. */
export function fileOwnNodeMemory (folder: string, say: (line: string) => void = (line) => { console.log(line) }): OwnNodeMemory {
  const path = join(folder, OWN_NODE_MEMORY_FILE)
  const earlier = (): RememberedOwnNode => {
    try {
      return parseEarlier(readFileSync(join(folder, OWN_NODE_FILE), 'utf8'))
    } catch {
      return NO_REMEMBERED_NODE
    }
  }
  let current: RememberedOwnNode | undefined
  return {
    read: () => {
      if (current !== undefined) return current
      try {
        current = parse(readFileSync(path, 'utf8'))
      } catch (error) {
        current = (error as { code?: unknown } | null)?.code === 'ENOENT' ? earlier() : NO_REMEMBERED_NODE
      }
      return current
    },
    write: (next) => {
      current = next
      try {
        writeFileAtomic(path, JSON.stringify({ version: FILE_VERSION, chosen: next.chosen, ...(next.place === undefined ? {} : { host: next.place.host, port: next.place.port }) }), 0o600)
      } catch {
        say('[orivon][swarm-node] where the person\'s own node is could not be written; the gate that keeps pages away from it is armed again once the node\'s page has loaded after a restart')
      }
    }
  }
}

/** What is remembered for this run only: a private session, which keeps nothing, and a run with no profile folder. */
export function memoryOwnNodeMemory (): OwnNodeMemory {
  let current = NO_REMEMBERED_NODE
  return { read: () => current, write: (next) => { current = next } }
}
