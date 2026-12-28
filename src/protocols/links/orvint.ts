// `orvint://GUI/<package.name>`: the one link a web page may give into a package's own page of the browser. The name is
// the only thing the link carries, and it is read as a package name is written (`isPackageName`), so every other
// character a link could hold (a query, a fragment, an escape, a second segment, a credential) fails that check and
// the link is refused whole, never repaired or decoded.

import { isPackageName } from '../../integrations/package-name.js'
import { ORVINT_SCHEME } from '../reserved-names.js'
import { accept, MAX_LINK_LENGTH, refuse, type ParseResult } from './result.js'

export interface OrvintLink {
  readonly kind: 'gui'
  /** The name of the package whose GUI page the link names. */
  readonly name: string
}

const SCHEME_PREFIX = `${ORVINT_SCHEME}:`
const GUI_PREFIX = new RegExp(`^${ORVINT_SCHEME}://gui/`, 'i')

/** Whether the link's scheme is `orvint`, whatever follows: the link is then the parser's to accept or refuse, and no other part of the browser's to hand elsewhere. */
export function isOrvintLink (url: string): boolean {
  return url.slice(0, SCHEME_PREFIX.length).toLowerCase() === SCHEME_PREFIX
}

/** Reads `url` exactly as given: a caller that has typed text trims it first, a link a page sent is read as the browser parsed it. */
export function parseOrvintLink (url: string): ParseResult<OrvintLink> {
  if (url.length > MAX_LINK_LENGTH) return refuse('the link is longer than any link read')
  const head = GUI_PREFIX.exec(url)
  if (head === null) return refuse(isOrvintLink(url) ? 'the only orvint link is orvint://GUI/<package name>' : 'not an orvint link')
  const rest = url.slice(head[0].length)
  const name = rest.endsWith('/') ? rest.slice(0, -1) : rest
  if (!isPackageName(name)) return refuse('the name is not a package name: lower case labels of letters, digits and hyphens, joined by dots, with nothing after them')
  return accept({ kind: 'gui', name })
}
