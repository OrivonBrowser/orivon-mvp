// A line that names a Web3 Score provider, as nodes a surface can wrap: the qualifier of a name that passes for the browser's
// or for another provider (`providerNameShown`) is a node of its own that a line never breaks, so when the line is longer than its room the
// name before it is what wraps and the qualifier is read whole. A line with no qualifier is its text alone.
import { splitQualifier } from '../../../trust/provider-name.js'
import { h } from './dom.js'

/** The class of the node that holds the qualifier: a surface that wraps provider names gives it `white-space: nowrap`. */
export const QUALIFIER_CLASS = 'provider-qualifier'

export function withQualifier (line: string): Array<string | HTMLElement> {
  const split = splitQualifier(line)
  return split === undefined ? [line] : [split.before, h('span', { className: QUALIFIER_CLASS }, split.qualifier)]
}
