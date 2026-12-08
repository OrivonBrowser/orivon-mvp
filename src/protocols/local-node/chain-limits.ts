// How large the Swarm node's call for the chain may be. The node is a program that hostile peers can steer, and its page answers each call by reading a JSON-RPC request text,
// so the bounds are applied to that text and to the values in it before a call is made of it (`src/protocols/swarm-node/chain-mapper.ts`, `src/packages/swarm/node/chain-import.ts`).
// Every figure is *provisional*: the largest value the standard takes (src/standards/official/gnosis-net-0-1.json) and a little room, to be tightened
// if the node is found to need less.

/** The most bytes a call's data or a raw transaction holds: the standard's own bound for both. */
export const MAX_CHAIN_DATA_BYTES = 131_072
/** The most addresses and the most topics a log filter holds: the standard's own. */
export const MAX_CHAIN_FILTER_ADDRESSES = 32
export const MAX_CHAIN_FILTER_TOPICS = 4

/** Room for the other fields of the object that holds the largest datum (six quantities, two addresses, the field names). */
const FIELDS_ROOM = 4_096
/** The JSON-RPC request text the node's import takes: the largest datum written in hexadecimal, and the room for the rest of the request. */
export const MAX_CHAIN_BODY_CHARS = 2 * MAX_CHAIN_DATA_BYTES + FIELDS_ROOM
