// A publisher-side warning, never an inference (ADR-0011: the manifest
// declares its own files; the loader never adds to that list). An entry
// document that loads a same-origin script, stylesheet or image its
// manifest does not declare installs cleanly and then renders blank: that
// file is not pinned, so the cache refuses it. Naming those files in the
// log at install is what makes that failure findable.

import type { Manifest } from '../../contracts/index.js'
import type { BundleTree } from '../../broker/policy/bundle-hash.js'
import { canonicalAssetPath } from '../../broker/policy/canonical-path.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import { entryCanonicalPath } from './bundle.js'
import type { LoaderStorage } from '../cache/storage.js'

/** The elements that load a subresource. `<a href>` is a navigation, not an asset, and is left out. */
const SUBRESOURCE_TAG = /<(?:script|link|img|source|video|audio|track|iframe|embed)\b/gi
/** The result is only a log line, so this much of a document, and of one tag, is what is looked at. */
const DOCUMENT_LIMIT = 2 * 1024 * 1024
const TAG_LIMIT = 4096
const SPACE = /\s/

/**
 * The first `src` or `href` of the tag whose name ends at `from`, and where the reading stopped. One forward pass
 * of at most `TAG_LIMIT` characters; the caller resumes at `end`, so no character is read twice.
 */
function tagReference (html: string, from: number): { value: string | undefined, end: number } {
  const tag = html.slice(from, from + TAG_LIMIT)
  let at = 0
  const skip = (test: (char: string) => boolean): void => { while (at < tag.length && test(tag.charAt(at))) at++ }
  const space = (char: string): boolean => SPACE.test(char)
  while (at < tag.length) {
    skip((char) => space(char) || char === '/')
    if (tag.charAt(at) === '>') break
    const nameStart = at
    at++
    skip((char) => !space(char) && char !== '/' && char !== '>' && char !== '=')
    const name = tag.slice(nameStart, at).toLowerCase()
    skip(space)
    if (tag.charAt(at) !== '=') continue
    at++
    skip(space)
    const quote = tag.charAt(at)
    let value: string
    if (quote === '"' || quote === '\'') {
      const close = tag.indexOf(quote, at + 1)
      if (close === -1) { at = tag.length; break }
      value = tag.slice(at + 1, close)
      at = close + 1
    } else {
      const start = at
      skip((char) => !space(char) && char !== '>')
      if (at === tag.length && from + at < html.length) break
      value = tag.slice(start, at)
    }
    if (name === 'src' || name === 'href') return { value, end: from + at }
  }
  return { value: undefined, end: from + at }
}

/** The same-origin canonical paths `html` (served at `documentUrl`) loads that are not in `pinned`, sorted. */
export function undeclaredReferences (html: string, documentUrl: string, pinned: ReadonlySet<string>): string[] {
  const origin = originFromUrl(documentUrl)
  const found = new Set<string>()
  const document = html.slice(0, DOCUMENT_LIMIT)
  const tags = new RegExp(SUBRESOURCE_TAG)
  while (tags.exec(document) !== null) {
    const { value, end } = tagReference(document, tags.lastIndex)
    tags.lastIndex = end
    const raw = (value ?? '').trim()
    if (raw === '' || /^(?:data|blob|javascript|about):/i.test(raw)) continue
    let resolved: string
    try {
      resolved = new URL(raw, documentUrl).href
    } catch {
      continue
    }
    if (originFromUrl(resolved) !== origin) continue
    const path = canonicalAssetPath(resolved)
    if (path === null || path === '/' || pinned.has(path)) continue
    found.add(path)
  }
  return [...found].sort()
}

/** Logs the entry document's undeclared same-origin subresources, if any. Never throws: a warning must not fail an install. */
export async function warnUndeclaredReferences (storage: LoaderStorage, origin: string, manifest: Manifest, tree: BundleTree): Promise<void> {
  try {
    const entryPath = entryCanonicalPath(origin, manifest.entry)
    if (entryPath === null) return
    const bytes = await storage.readAsset(origin, entryPath)
    if (bytes === undefined) return
    const missing = undeclaredReferences(new TextDecoder().decode(bytes.subarray(0, DOCUMENT_LIMIT)), `${origin}${entryPath}`, new Set(tree.assets.map((asset) => asset.path)))
    if (missing.length === 0) return
    console.warn(`[loader] ${origin}'s entry document loads ${String(missing.length)} same-origin file(s) its manifest's "assets" does not declare; they are not pinned and will not be served: ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? ', ...' : ''}`)
  } catch (error) {
    console.error('[loader] could not check the entry document for undeclared assets', origin, error)
  }
}
