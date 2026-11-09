// How large a node's call for the chain may be. The node's process is Orivon's own code around a program that hostile peers can steer, and the
// message it posts is copied whole into main's memory before main reads a word of it: Electron puts no cap on one message (README.md, section
// "A node's call for the chain has a size") so the bound is applied by the process before it posts, and again by main before it uses what arrived.
// Every figure is *provisional*: the largest value the standard takes (src/standards/official/gnosis-net-0-1.json) and a little room, to be tightened
// if the node is found to need less.

/** The most bytes a call's data or a raw transaction holds: the standard's own bound for both. */
export const MAX_CHAIN_DATA_BYTES = 131_072
/** The most addresses and the most topics a log filter holds: the standard's own. */
export const MAX_CHAIN_FILTER_ADDRESSES = 32
export const MAX_CHAIN_FILTER_TOPICS = 4

/** Room for the other fields of the object that holds the largest datum (six quantities, two addresses, the field names). */
const FIELDS_ROOM = 4_096
/** One argument, counted as `chainCallFits` counts: the largest datum and the small fields beside it. */
export const MAX_CHAIN_ARG_BYTES = MAX_CHAIN_DATA_BYTES + FIELDS_ROOM
/** All the arguments of one call: one such argument and the small rest of the call. An honest call holds one large value at most. */
export const MAX_CHAIN_CALL_BYTES = MAX_CHAIN_ARG_BYTES + FIELDS_ROOM
/** The JSON-RPC request text the node's import takes: the largest datum written in hexadecimal, and the room for the rest of the request. */
export const MAX_CHAIN_BODY_CHARS = 2 * MAX_CHAIN_DATA_BYTES + FIELDS_ROOM

/** The deepest nesting and the most entries in one list or object that a call can have: a filter is three deep and holds at most 32 entries in a list. */
const MAX_DEPTH = 6
const MAX_ENTRIES = 64

/** Spent from by `measure`; what is left says how much more a value may hold. */
interface Budget { left: number }

/**
 * Takes `value`'s size from `budget` and says whether it fit. A string counts its characters, bytes their length, a number 8 and any other plain scalar 1; a list or
 * an object counts its entries (and an object its field names). It stops at the first value that does not fit, so a large value is never walked, and a value that
 * is not one a call carries (a cycle, a nest deeper than `MAX_DEPTH`, a list or object of more than `MAX_ENTRIES`, a big integer, a function, a class instance) does not fit.
 */
function measure (value: unknown, budget: Budget, depth: number): boolean {
  const spend = (bytes: number): boolean => {
    budget.left -= bytes
    return budget.left >= 0
  }
  switch (typeof value) {
    case 'string': return spend(value.length)
    case 'number': return spend(8)
    case 'boolean': case 'undefined': return spend(1)
    case 'object': break
    default: return false
  }
  if (value === null) return spend(1)
  if (depth >= MAX_DEPTH) return false
  if (ArrayBuffer.isView(value)) return spend(value.byteLength)
  if (Array.isArray(value)) {
    if (value.length > MAX_ENTRIES) return false
    for (const entry of value) if (!measure(entry, budget, depth + 1)) return false
    return true
  }
  const prototype = Object.getPrototypeOf(value) as unknown
  if (prototype !== Object.prototype && prototype !== null) return false
  let entries = 0
  for (const key in value) {
    entries += 1
    if (entries > MAX_ENTRIES || !spend(key.length) || !measure((value as Record<string, unknown>)[key], budget, depth + 1)) return false
  }
  return true
}

/** Whether the arguments of a node's call are small enough to post, or to use: each within `MAX_CHAIN_ARG_BYTES` and all within `MAX_CHAIN_CALL_BYTES`. */
export function chainCallFits (args: readonly unknown[]): boolean {
  const whole: Budget = { left: MAX_CHAIN_CALL_BYTES }
  for (const arg of args) {
    const one: Budget = { left: MAX_CHAIN_ARG_BYTES }
    if (!measure(arg, one, 0)) return false
    whole.left -= MAX_CHAIN_ARG_BYTES - one.left
    if (whole.left < 0) return false
  }
  return true
}
