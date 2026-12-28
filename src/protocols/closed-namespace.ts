// What a page says of a name under a closed namespace: one whose name resolver the build lists is not added yet, so the router keeps the engine row off (`name-router.ts`,
// `NameRow.closed`). The words are one place, for the registry's refusal and the chain's, so neither ends in "no usable record", which would say the name has none.

/** The longest reason a closed namespace carries to the host and to a page: the words main wrote, which are never a record's own text. */
export const MAX_CLOSED_WHY = 300

/** The namespace a name is under, as the router writes it (`.example`), or the whole name when it has no dot. */
const namespaceOf = (name: string): string => {
  const dot = name.lastIndexOf('.')
  return dot === -1 ? name : name.slice(dot).toLowerCase()
}

/**
 * The page's words for `name` under a closed namespace: the resolver is not added yet and `why`, nothing was looked up in DNS or anywhere else, and the browser tries to add
 * the resolver again when it next starts. `namespace` defaults to the name's own top-level domain.
 */
export function closedNamespaceWords (name: string, why: string, namespace: string = namespaceOf(name)): string {
  return `${name} cannot be looked up yet: the name resolver this browser carries for ${namespace} names is not added (${why}). Nothing was looked up in DNS or anywhere else. Orivon tries to add it again the next time it starts; to look these names up in DNS instead, put Orivon above it in Name resolution, under Integrations.`
}
