// What the verifier host says of who publishes a site: for a `.eth` name, who controls it and the IPNS key it names; for a DNS name, the
// DNSLink values DNS gives. The longest key an answer may carry and the shape of the answers. `protocol.ts` re-exports it, so the host's
// whole vocabulary stays one import.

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

/** The DNSLink values a domain publishes, as DNS says them: sorted, each of the form of a DNSLink value, and never proven, since nobody checks a DNS answer. */
export interface DnslinkValuesAnswer {
  readonly values: readonly string[]
}
