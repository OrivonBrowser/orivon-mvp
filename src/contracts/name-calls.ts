// Transcribed from docs/architecture/integrations.md, section "What a manifest may declare".
//
// name-calls.ts - What a name-resolution integration declares about the calls to its name system's contracts:
// the closed list of call shapes and the reads each needs. ./integrations.ts re-exports every type here.

/**
 * What a call to a contract of a name system does, as one of a closed list. The browser words each shape itself: the headline,
 * the rows and the chips of the signing sheet are its own, and a declaration only says which shape a function is and which
 * argument plays which part. A function that fits no shape is not declared, and a shape is added by a browser release, never by
 * a declaration. Each shape names the arguments it takes and the reads it needs (`NameCallFunction.now`, `NameCallFunction.nameOf`).
 */
export type NameCallShape =
  /** Registers a name. Takes `name`. Needs `now`: the holder of the name, `name` to `address`. */
  | 'claim-name'
  /** Gives a name to an account. Takes `name` and `account`. Needs `now`: the holder, `name` to `address`. */
  | 'give-name'
  /** Changes a record of a name, or where it points. Takes `name`, optionally `key`, and `value`. Needs `now`: the record, `name` and `key` if the function has one, to the kind of `value`. */
  | 'set-record'
  /** Removes a record of a name. Takes `name` and optionally `key`. Needs `now`: the record, `name` and `key` if the function has one, to a value. */
  | 'clear-record'
  /** Lets an account change the records of a name. Takes `name` and `account`. Needs `now`: the manager, `name` to `address`. */
  | 'set-manager'
  /** Stops the manager of a name changing its records. Takes `name`. Needs `now`: the manager, `name` to `address`. */
  | 'clear-manager'
  /** Shows a name as the name of the signing address. Takes `name`. Needs `now`: the primary name, `signer` to a name. */
  | 'set-primary'
  /** Stops showing a name for the signing address. Takes no argument. Needs `now`: the primary name, `signer` to a name. */
  | 'clear-primary'
  /** Gets a name ready to become a token. Takes `name`. Needs no read. */
  | 'prepare-wrap'
  /** Makes a name a token the signer holds. Takes `name`. Needs no read. */
  | 'wrap'
  /** Turns a token back into its name. Takes `token`. Needs `nameOf`: the name a token stands for, `token` to a name. */
  | 'unwrap'

/**
 * The part one argument of a declared function plays, and how the browser reads its bytes. Every argument has exactly one part,
 * and a part is used by at most one argument of a function. The ABI type of the argument has to be the one its part is read from:
 *
 * - `name` is a `bytes32` read `as: 'label-bytes32'` (the label's bytes from the left, the rest zero) or `'namehash'` (the name's hash, as a name system's
 *   resolvers may take it), `bytes` read as `'dns-name'` (DNS wire format), or `string` read as `'name-string'` (the whole name). A hash cannot be read back
 *   into a name, so the sheet shows a name for `'namehash'` only when a candidate hashes to it: the name the call in progress was made for, which the
 *   chain that asked carries (the name a names function it serves was called with). A call whose hash no candidate matches is drawn with the hash and
 *   the caution that the browser cannot tell which name it changes; what the name holds now is still the browser's read of that hash.
 * - `key` is a `string`: the name of a record.
 * - `account` is an `address`.
 * - `token` is a `uint256`: the id of a wrapped name.
 * - `value` is read `as: 'address'` (an `address`), `'text'` (a `string`), `'contenthash'` (`bytes`) or `'bytes32'` (a `bytes32`).
 *
 * An argument of any other type (an array, a tuple, an integer that is not a token) cannot be declared.
 */
export type NameCallArg =
  | { readonly role: 'name', readonly as: 'label-bytes32' | 'namehash' | 'dns-name' | 'name-string' }
  | { readonly role: 'key' }
  | { readonly role: 'account' }
  | { readonly role: 'token' }
  | { readonly role: 'value', readonly as: 'address' | 'text' | 'contenthash' | 'bytes32' }

/**
 * A view function the browser calls itself, to read what a declared call changes. The browser passes each argument from the
 * call it is drawing (`name`, `key` and `token` as the call wrote them, `signer` as the address that signs), asks through the
 * person's own node of the chain at the latest block, and decodes the answer strictly as `returns`. What the integration's own
 * resolver answers plays no part: the value the sheet draws as the one now is the browser's read, shown as such, and marked
 * `(not verified)` when the node cannot prove it.
 */
export interface NameCallRead {
  /** Canonical: `name(type,type)`, with no spaces and no parameter names. */
  readonly signature: string
  /** What the browser passes for each parameter of `signature`, in order. */
  readonly args: readonly ('name' | 'key' | 'signer' | 'token')[]
  /** How the answer is read. */
  readonly returns: 'address' | 'text' | 'contenthash' | 'bytes32' | 'label-bytes32' | 'dns-name' | 'name-string'
}

/** One function of a declared contract: how the browser recognises a call to it and what it says about it. */
export interface NameCallFunction {
  /** Canonical: `name(type,type)`, with no spaces and no parameter names. The browser computes the selector from it and finds the selector in the contract's code. */
  readonly signature: string
  /** What the function does, as one of the browser's shapes. */
  readonly shape: NameCallShape
  /** The part each argument plays, one per parameter of `signature`, in order. */
  readonly args: readonly NameCallArg[]
  /** The read of what the call changes, for every shape that lists one. */
  readonly now?: NameCallRead
  /** The read of the name a token stands for, for `unwrap`. */
  readonly nameOf?: NameCallRead
}

/**
 * One contract of a name system, with the functions the browser may word. The code hash and the namespace are what the browser
 * checks the contract by, not what it takes on trust: it compares the code at `address` (and, behind a proxy, at
 * `implementation`) against these hashes at install and again at every signing sheet, and a call to a contract whose code
 * changed reads as an unknown call, with a warning that the description no longer holds.
 */
export interface NameCallContract {
  /** A chain the browser runs a node for. */
  readonly chainId: number
  /** `0x` and 40 lower-case hexadecimal digits. */
  readonly address: string
  /** `0x` and 64 lower-case hexadecimal digits: the Keccak-256 hash of the code at `address`. */
  readonly codeHash: string
  /**
   * For an ERC-1967 proxy: the implementation it points to and the hash of that code. The browser reads the proxy's
   * implementation slot and checks it against this address. Omitted for a contract that is not a proxy, which the browser
   * checks holds no proxy slot; any other kind of proxy is refused.
   */
  readonly implementation?: { readonly address: string, readonly codeHash: string }
  /** The namespace the contract's names belong to: one of the integration's own `namespaces`, and never `*`. */
  readonly namespace: string
  /** At most 16. Each is a function the browser words, and the others are not read. */
  readonly functions: readonly NameCallFunction[]
}
