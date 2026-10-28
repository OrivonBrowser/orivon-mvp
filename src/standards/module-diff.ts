// What a changed definition of a code changes for the groups already granted. A grant names a code and a group, so a
// group whose meaning moved carries a grant the person never gave.

import { canonicalJson } from './canonical-json.js'
import type { StandardModule } from './module-format.js'

/** The text two definitions of one group are compared by: the group itself, its functions, and the decoder the module explains payloads with. */
function groupMeaning (module: StandardModule, id: string): string {
  const functions = Object.fromEntries(Object.entries(module.functions).filter(([, spec]) => spec.group === id))
  return canonicalJson({ group: module.groups[id], functions, decoder: module.decoder ?? null, keyedBy: module.keyedBy ?? null })
}

/**
 * The groups of `before` that `after` leaves meaning something else: a different section, risk, words, set of functions
 * (their arguments, results, deadline or effect), keying or decoder, and a group `after` no longer has. A group only
 * `after` has is new, so no earlier grant covers it.
 */
export function redefinedGroups (before: StandardModule, after: StandardModule): readonly string[] {
  return Object.keys(before.groups).filter((id) => after.groups[id] === undefined || groupMeaning(before, id) !== groupMeaning(after, id))
}
