// Whether a path the manifest declares (`entry`, `assets`) names a file of the bundle, and which file it names. Split
// out of manifest.ts (Rule 2), whose `reject` it uses.

import { collisionKey, isValidCanonicalPath } from '../../broker/policy/canonical-path.js'
import { describeValue, reject } from './manifest.js'

const ENDS_IN_EXTENSION = /\.(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{1,16}$/

/** The collision key of the file a declared path names: a query or fragment names no other file. */
export function fileKey (path: string): string {
  return collisionKey(path.replace(/[?#].*$/s, ''))
}

/**
 * Shared by `entry` and each element of `assets` (ADR-0011) -- both are a
 * path relative to the app root (e.g. `"index.html"`), never a canonical
 * `/`-rooted path, so both are validated by PREFIXING one and reusing
 * canonical-path.ts's isValidCanonicalPath, rather than a second
 * traversal/control-char checker (Rule 3). That catches `..`, NUL and
 * control bytes, encoded traversal, Windows-reserved names and trailing
 * dot/space -- everything T1/T10 care about.
 *
 * Full membership -- "does the bundle actually have a leaf at this path" --
 * is explicitly NOT this file's job: ADR-0009's amendment assigns that check
 * to the app loader's fetch step, which needs the fetched asset tree this
 * file never sees (see this file's header).
 *
 * PERCENT-ENCODED FIRST. isValidCanonicalPath is built to check
 * `URL.pathname` output, which is ALWAYS already percent-encoded -- but a
 * manifest author writes a plain filename. Feeding the raw text straight in
 * made `isValidCanonicalPath`'s own re-derivation check ("does re-deriving
 * this path from itself change it") fire on nothing more than an ordinary
 * space or accented character, rejecting `"my app.html"` with a message that
 * told the author their filename was dangerous rather than that it needed
 * encoding.
 *
 * encodeEntrySegment below is NOT `new URL('/' + entry, BASE).pathname` on
 * the whole string -- that was tried and rejected, because the URL parser
 * ALSO resolves dot-segments as part of building a pathname: it silently
 * turns `"../../../etc/passwd"` into `"/etc/passwd"`, which then reads as a
 * perfectly ordinary canonical path and passes, defeating the traversal
 * check entirely rather than tripping it. Encoding PER SEGMENT (split on the
 * real `/` characters already in `entry`, a `.`/`..` segment passed through
 * UNTOUCHED) keeps every dot-segment literally present, so
 * isValidCanonicalPath's own re-derivation and decode-and-recheck logic
 * still catches `..`, encoded traversal (`"..%2Fevil.html"`, which decodes
 * to a literal `..` segment) and Windows-reserved names exactly as before --
 * verified against all three in this file's test suite, not assumed.
 */
export function validateRelativePath (field: string, path: string): void {
  if (path.startsWith('/')) {
    reject(`${field} must be a path relative to the app root, without a leading slash: ${describeValue(path)}`)
  }
  if (isAbsoluteUrl(path)) {
    reject(`${field} must not be an absolute URL or use a URL scheme: ${describeValue(path)}`)
  }
  const canonical = '/' + path.split('/').map(encodeEntrySegment).join('/')
  if (!isValidCanonicalPath(canonical)) {
    reject(`${field} is not a safe relative path: ${describeValue(path)}`)
  }
  // The URL parser cuts a name at `?` or `#` and drops tabs and line breaks. After a file name they are a query or
  // fragment, which changes nothing about the file; anywhere else they are part of a name, which would be read as another.
  const cut = path.search(/[?#]/)
  if (/[\u0000-\u001f\u007f]/.test(path) || (cut !== -1 && !ENDS_IN_EXTENSION.test(path.slice(0, cut)))) {
    reject(`${field} must not hold a control character, or "?" or "#" inside a file name (write "%3F" or "%23"): ${describeValue(path)}`)
  }
}

/**
 * Percent-encodes one path segment the way `URL.pathname` would encode it in
 * isolation -- but never joined through a base, so there is no adjacent `/`
 * for a `.` or `..` segment to resolve against. A literal `.` or `..`
 * segment is returned untouched rather than risk it disappearing into a
 * dot-segment resolution this function must never perform (see
 * validateEntry's comment). `encodeURIComponent` is not used here because it
 * ALSO escapes `%`, which would double-encode a percent-escape the author
 * already wrote on purpose (`"..%2Fevil.html"` would become
 * `"..%252Fevil.html"`, silently changing what the string decodes to and
 * hiding the traversal attempt from isValidCanonicalPath's decode step).
 */
function encodeEntrySegment (segment: string): string {
  if (segment === '.' || segment === '..') return segment
  return new URL('https://canonicalisation.invalid/' + segment).pathname.slice(1)
}

/** True if `text` parses as a URL on its own -- i.e. it names a scheme, not a bundle-relative path. */
function isAbsoluteUrl (text: string): boolean {
  try {
    new URL(text)
    return true
  } catch {
    return false
  }
}
