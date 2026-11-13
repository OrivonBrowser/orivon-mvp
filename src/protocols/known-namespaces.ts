// The namespaces Orivon takes from DNS at every launch, whether or not a resolver for them is installed yet: Chromium
// reads its host-resolver rules once at launch, so a resolver added while the browser runs works at once only for a
// namespace that was already mapped. A top-level domain on this list is the browser's own decision about which names
// DNS does not answer.
//
// A namespace is listed when an integration Orivon's own catalogue offers serves it. Each entry is not reserved
// (`isReservedNamespace`: the special-use names and the two-letter labels ISO 3166-1 holds), is not on the ICANN list
// itself, and fits the namespace grammar; `tests/known-namespaces.test.ts` checks all three over every entry. An entry
// leaves the list when ICANN delegates it.

/** A dot and a label, in the order the namespaces were added. */
export const KNOWN_NAMESPACES: readonly string[] = Object.freeze([
  // The Orivon ID site's own resolver serves <label>.orv for <label>.v1.orivonid.eth.
  '.orv'
])
