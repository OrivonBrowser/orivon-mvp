// The addresses and references a text names, each in the one spelling that two spellings of the same address share. A key is what the record of
// what an AI agent was shown is compared by: a web address is its normalised form (scheme, host in lower case, default port left out, no fragment;
// the query stays, since it is where data hides), and a content reference is the canonical content id, or the digest it holds, with the path after it.
import { CID } from 'multiformats/cid'
import { canonicalContentId as canonicalCid } from '../../standards/content-id.js'
import { digestContentId, digestHexOf, digestHexOfContentId } from '../../standards/record-reading.js'

/** The longest address a key is made of: one a read can name (`web-fetch/limits.ts`), so a longer one can never be compared with. */
export const MAX_ADDRESS_CHARS = 2048

/** The most characters of one text scanned for addresses, and of all the text of one answer: past them nothing more is noted. */
export const MAX_SCAN_CHARS = 200_000
export const MAX_ANSWER_CHARS = 400_000

const ADDRESS = /\bhttps?:\/\/[^\s<>"'`\\]+/giu
/** An address written without its scheme, as a person types one in a sentence: a name with a top-level label, a port and a path. Read as https. */
const BARE = /(?<![\w@/.:-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?::\d{1,5})?(?:[/?#][^\s<>"'`]*)?/giu
const TRAILING = /[.,;:!?)\]}>]$/u
/** A content id or digest as written, then an optional path; whatever is written before it (a scheme, a namespace) is no part of the key. */
const REFERENCE = /(?<![A-Za-z0-9])(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,128}|[0-9a-fA-F]{64})(?![A-Za-z0-9])((?:\/[^\s"'<>()[\]{}]*)?)/gu

/** `text` as the one spelling of a web address, or undefined for anything that is not an http or https address. */
export function normalAddress (text: string): string | undefined {
  if (text.length > MAX_ADDRESS_CHARS * 3) return undefined
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  url.hash = ''
  return url.href.length > MAX_ADDRESS_CHARS ? undefined : url.href
}

/** `text` without the marks of `marks` at its end. A loop: a `[marks]+$` pattern retries from every mark of a long run, which is the square of its length. */
export function withoutTrailing (text: string, marks: string): string {
  let end = text.length
  while (end > 0 && marks.includes(text[end - 1] as string)) end -= 1
  return text.slice(0, end)
}

/** A path with no slash at either end. */
export const withoutSlashes = (path: string): string => withoutTrailing(path.replace(/^\/+/u, ''), '/')

/** The path after a reference as the key keeps it: no slash at either end, and nothing at all when it names the root. */
function pathSuffix (path: string | undefined): string {
  const trimmed = withoutSlashes(path ?? '')
  return trimmed === '' ? '' : `/${trimmed}`
}

/**
 * The keys of a content id or digest, with `path` after it. A digest has up to three spellings (its 64 hex characters, the content id written from
 * them, and the canonical CIDv1 of any content id that holds it), and they are one reference, so a text that spelled it one way and a read that names it
 * another match. A content id keeps its codec in its own key: one that only holds a shown digest under another codec is not the one shown.
 */
export function referenceKeys (token: string, path?: string): string[] {
  const suffix = pathSuffix(path)
  const keys: string[] = []
  const cid = canonicalCid(token)
  if (cid !== undefined) {
    keys.push(`ref:${cid}${suffix}`)
    const digest = digestHexOfContentId(CID.parse(cid))
    if (digest !== undefined) keys.push(`ref:${digest}${suffix}`)
  }
  const hex = digestHexOf(token)
  if (hex !== undefined) keys.push(`ref:${hex}${suffix}`, `ref:${digestContentId(hex)}${suffix}`)
  return [...new Set(keys)]
}

/** The one key a read of `reference` and `path` is compared by: a spelling that is no reference at all is its own key, which nothing a text names equals. */
export function readKey (reference: string, path?: string): string {
  return referenceKeys(reference.trim(), path)[0] ?? `raw:${reference}${pathSuffix(path)}`
}

/** The address with the punctuation that closes a sentence or a bracket taken off the end, one mark at a time: each stop is a key of its own. */
function trimmed (token: string): string[] {
  const forms = [token]
  let current = token
  while (forms.length < 4 && TRAILING.test(current)) {
    current = current.slice(0, -1)
    forms.push(current)
  }
  return forms
}

export interface Named {
  readonly addresses: Set<string>
  readonly references: Set<string>
}

/** Every web address and content reference `text` writes, as keys. Only the start of a long text is read. With `bare`, a name written without its scheme counts as an https address: for words a person typed. */
export function keysIn (text: string, options: { readonly bare?: boolean } = {}): Named {
  const named: Named = { addresses: new Set(), references: new Set() }
  const read = text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text
  for (const match of read.matchAll(ADDRESS)) {
    for (const form of trimmed(match[0])) {
      const key = normalAddress(form)
      if (key !== undefined) named.addresses.add(key)
    }
  }
  if (options.bare === true) {
    for (const match of read.matchAll(BARE)) {
      for (const form of trimmed(match[0])) {
        const key = normalAddress(`https://${form}`)
        if (key !== undefined) named.addresses.add(key)
        // A name is looked up as written, capitals included, so the person's own spelling is one of its keys.
        named.references.add(readKey(form.split(/[/?#:]/u, 1)[0] ?? ''))
      }
    }
  }
  // The name of an address shown or typed is shown with it: a lookup sends the name alone (`./read-calls.ts`).
  for (const address of named.addresses) named.references.add(readKey(new URL(address).hostname))
  for (const match of read.matchAll(REFERENCE)) {
    const token = match[1]
    if (token === undefined) continue
    // A path longer than a read can name is compared with nothing, so only the reference itself is kept.
    const written = match[2] ?? ''
    const path = written.length > MAX_ADDRESS_CHARS ? '' : withoutTrailing(written, '.,;:!?')
    for (const key of [...referenceKeys(token), ...(path === '' ? [] : referenceKeys(token, path))]) named.references.add(key)
  }
  return named
}
