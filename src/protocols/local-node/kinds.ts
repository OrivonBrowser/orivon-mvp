// The kinds of node the one utility-process entry can run, by name. A new
// kind is a line here, and nothing else in this folder names one.

import type { NodeKind } from './kind.js'

/** No node this build ships runs in the utility process: each is an installed integration's page. */
const KINDS: ReadonlyMap<string, NodeKind> = new Map<string, NodeKind>()

export function kindNamed (name: string): NodeKind | undefined {
  return KINDS.get(name)
}
