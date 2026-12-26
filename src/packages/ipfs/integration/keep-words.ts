// What a page is told when the node that keeps and announces its folders cannot do what it asked, in a closed set of sentences. The router gives every
// `unavailable` one wording so that a page never reads which provider failed or why; these are the few the node's page says (`../../../main/standards/failure-words.ts`),
// because a site can act on them: show the person the setting to turn on, offer the bytes instead of a content id, or ask again when the node is free. The
// node's page passes a reason of its own keep on only when it is exactly one of these (eight of the ten), or begins with `NODE_DOWN_WORDS`, whose tail is the node's
// own detail and goes no further; it says the other two of its own switches. Nothing here names a content id, a key, a name, an address or a path.

/** Visitors have no way to reach this computer: the router's port is switched off and no relay is named. */
export const NO_WAY_WORDS = 'publishing needs a way to be reached: turn on Open a port for published sites in Settings, under Web3, or set a relay there'

/** The person switched announcing off. */
export const PAUSED_WORDS = 'announcing is switched off: turn on Keep published sites announced in Settings, under Web3'

/** The person reads IPFS from public gateways, or the node's row is Off: there is no node to keep or announce anything. */
export const NO_NODE_WORDS = 'IPFS is read from public gateways, which keep nothing: adding and keeping content need the IPFS node Orivon runs on this computer'

/** The node is on but did not start, or did not answer its health check: Settings, under Web3, says why. */
export const NODE_DOWN_WORDS = 'the IPFS node Orivon runs on this computer is not running and could not be started now: Settings, under Web3, says why'

/** Another program had the node's port first, so what answers there is not this browser's node: nothing is kept in it, announced by it or named by it. */
export const PORT_TAKEN_WORDS = 'another Orivon or program has the IPFS node\'s port: close it and restart Orivon'

/** The space every site's pins and files share is used up. */
export const SPACE_FULL_WORDS = 'the space this computer keeps for sites is full'

/** A pin is the node fetching content and keeping it: content it could not fetch from the network in time is not kept. */
export const NOT_ON_NETWORK_WORDS = 'the IPFS node could not fetch that content from the network in time to keep it: add its bytes to the node, or try again'

/** What the node can do that a request may need, as the words of its health answer name it. */
export type NodeFeature = 'add' | 'pin' | 'car' | 'provide' | 'ipns' | 'sealed-keys' | 'ipns-lifetime' | 'ipns-put' | 'ipns-put-once' | 'ipns-put-background' | 'addresses' | 'providers' | 'ipns-not-found-checked' | 'ipns-publish-background'

const FEATURE_VERBS: Readonly<Record<NodeFeature, string>> = { add: 'add content', pin: 'keep content', car: 'import a folder', provide: 'announce content', ipns: 'publish a name', 'sealed-keys': 'keep keys sealed', 'ipns-lifetime': 'make a name valid longer than its default', 'ipns-put': 'keep a record somebody else signed', 'ipns-put-once': 'put a record once and keep nothing', 'ipns-put-background': 'answer a put before it has finished', addresses: 'say where it can be dialled', providers: 'look up who provides content', 'ipns-not-found-checked': 'say that a name has no record', 'ipns-publish-background': 'answer a publish before it has finished' }

/** The header of the node's health answer that names what it can do. */
export const NODE_FEATURES_HEADER = 'x-orivon-node-features'

/**
 * What the node's page says of a node that runs and answers but does not advertise `feature`. A node started without `--publish` advertises no announcing, which
 * is the state it is in until the person's first yes, and a node of an older build never does. The page reads it to tell a node that announces nothing
 * from a node that is not there; a site is told neither in these words.
 */
export const lacksWords = (feature: NodeFeature): string => `this IPFS node cannot ${FEATURE_VERBS[feature]}: it does not advertise that in ${NODE_FEATURES_HEADER}`

/** The node failed while keeping the content, for a reason that is this computer's (its block store, an address it was given), which is no sign that the network lacks the content. */
export const NODE_FAULT_WORDS = 'the IPFS node Orivon runs on this computer failed while keeping that content, a fault of this computer (its store or an address it was given) and not of the network'

/** The node keeps one thing at a time and is keeping other content now: a page that asks again once that is done is served. */
export const NODE_BUSY_WORDS = 'the IPFS node Orivon runs on this computer is keeping other content and keeps one thing at a time: ask again when it is done'

/** A block of the content is hashed or encoded in a way the node does not read, so it can neither check the block nor follow the content: asking again changes nothing. */
export const CANNOT_KEEP_WORDS = 'the IPFS node Orivon runs on this computer cannot keep that content: a block of it is hashed or encoded in a way the node cannot check or read'

const PAGE_WORDS: ReadonlySet<string> = new Set([NO_NODE_WORDS, PORT_TAKEN_WORDS, SPACE_FULL_WORDS, NOT_ON_NETWORK_WORDS, NODE_FAULT_WORDS, NODE_BUSY_WORDS, CANNOT_KEEP_WORDS])

/** Every sentence the node's page says to a page in this set. */
export const KEEP_PAGE_WORDS: readonly string[] = [NO_WAY_WORDS, PAUSED_WORDS, NO_NODE_WORDS, PORT_TAKEN_WORDS, NODE_DOWN_WORDS, SPACE_FULL_WORDS, NOT_ON_NETWORK_WORDS, NODE_FAULT_WORDS, NODE_BUSY_WORDS, CANNOT_KEEP_WORDS]

/** The words a page may be told for a reason of the node's page: the reason itself when it is one of the set, `NODE_DOWN_WORDS` for one that begins with it, else none. */
export function keepWordsOf (reason: string): string | undefined {
  if (reason.startsWith(NODE_DOWN_WORDS)) return NODE_DOWN_WORDS
  return PAGE_WORDS.has(reason) ? reason : undefined
}
