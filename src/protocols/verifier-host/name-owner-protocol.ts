// What the verifier host says of who controls a name: the longest key an answer may carry and the shape of the answer. `protocol.ts`
// re-exports it, so the host's whole vocabulary stays one import.

/** The longest IPNS key a name's owner answer may carry. */
export const MAX_IPNS_KEY = 128

/** Who controls a `.eth` name, as the shell compares it with what it recorded: the account (lower case), whether the NameWrapper holds the name, and the IPNS key the name's contenthash names, if it names one. */
export interface NameOwnerAnswer {
  readonly owner: string
  readonly wrapped: boolean
  readonly ipnsKey: string | null
  /** Who answered and whether it checked its answer; proven only when the owner and the key both are. */
  readonly provenance: { readonly by: string, readonly proven: boolean, readonly block?: number }
}
