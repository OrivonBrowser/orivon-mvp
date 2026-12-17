// What an installed integration's icon file has to be before the browser draws it beside the integration's name. The
// file is the site's: untrusted bytes shown next to a trusted name, so they are judged by content, never by extension,
// and leave main only as a `data:` URL of a type the build draws.
import { createHash } from 'node:crypto'
import { INTEGRATION_LIMITS } from '../../contracts/index.js'
import { isBuiltinSourceName } from '../../protocols/resolution/records.js'
import { skeletonOf } from '../../protocols/resolution/confusables.js'
import { asciiLookalikeFold } from '../../protocols/resolution/lookalike.js'
import { sniffImageType, toDataUrl } from '../browsing/favicon-format.js'
import type { SniffedImageType } from '../browsing/favicon-format.js'
import { BUILTIN_MARK_DIGESTS, BUILTIN_MARK_FILES } from './builtins/mark-digests.js'

/** The formats the contract names; the sniffer knows more (JPEG, GIF, BMP, AVIF), which an icon may not be. */
const DRAWN: ReadonlySet<SniffedImageType> = new Set(['image/png', 'image/webp', 'image/x-icon', 'image/svg+xml'])

/** A bitmap past this on a side is refused: a few KiB of PNG can declare a picture that takes gigabytes to decode. */
const MAX_SIDE = 1024

export type IconRefusal = 'too-large' | 'not-an-image' | 'active-content' | 'too-many-pixels' | 'too-complex'

export type IconVerdict =
  | { readonly ok: true, readonly url: string, readonly digest: string }
  | { readonly ok: false, readonly reason: IconRefusal }

const refuse = (reason: IconRefusal): IconVerdict => ({ ok: false, reason })

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const PNG_IHDR_END = 24

const isPng = (bytes: Uint8Array): boolean => bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, at) => bytes[at] === byte)
const ascii = (bytes: Uint8Array, at: number, length: number): string => String.fromCharCode(...bytes.subarray(at, at + length))
const le24 = (bytes: Uint8Array, at: number): number => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16)

/** The width and height a PNG's header declares, or undefined when it has none. */
function pngSize (bytes: Uint8Array): readonly [number, number] | undefined {
  if (bytes.length < PNG_IHDR_END || ascii(bytes, 12, 4) !== 'IHDR') return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return [view.getUint32(16), view.getUint32(20)]
}

/** The width and height a WebP's header declares, in whichever of its three layouts, or undefined when it has none. */
function webpSize (bytes: Uint8Array): readonly [number, number] | undefined {
  const layout = ascii(bytes, 12, 4)
  if (layout === 'VP8X' && bytes.length >= 30) return [le24(bytes, 24) + 1, le24(bytes, 27) + 1]
  if (layout === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
    const bits = (bytes[21] ?? 0) | ((bytes[22] ?? 0) << 8) | ((bytes[23] ?? 0) << 16) | ((bytes[24] ?? 0) << 24)
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]
  }
  if (layout === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return [((bytes[26] ?? 0) | ((bytes[27] ?? 0) << 8)) & 0x3fff, ((bytes[28] ?? 0) | ((bytes[29] ?? 0) << 8)) & 0x3fff]
  }
  return undefined
}

const sizeOk = (size: readonly [number, number] | undefined): boolean => size !== undefined && size[0] > 0 && size[1] > 0 && size[0] <= MAX_SIDE && size[1] <= MAX_SIDE

/** Whether every image of an ICO lies inside the file and, when it is a PNG, declares a size that can be drawn. */
function icoSizeOk (bytes: Uint8Array): boolean {
  if (bytes.length < 6) return false
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = view.getUint16(4, true)
  if (count === 0 || bytes.length < 6 + count * 16) return false
  for (let at = 0; at < count; at++) {
    const entry = 6 + at * 16
    const length = view.getUint32(entry + 8, true)
    const offset = view.getUint32(entry + 12, true)
    if (length === 0 || offset + length > bytes.length) return false
    const image = bytes.subarray(offset, offset + length)
    if (isPng(image) && !sizeOk(pngSize(image))) return false
  }
  return true
}

/** What an SVG may not hold, whatever it is drawn by: code, foreign content, and any reference to a file or an address. */
const SVG_ACTIVE: readonly RegExp[] = [
  /<\s*(?:[^\s<>/:="']+:)?(?:script|foreignobject|iframe|embed|object|applet|handler|listener|audio|video|canvas|link|meta|base|html|body)\b/i,
  /\bon[a-z]+\s*=/i,
  /(?:\bhref|\bsrc)\s*=\s*["'](?!\s*#)/i,
  /url\s*\((?!\s*["']?\s*#)/i,
  /<!doctype[^>]*\b(?:system|public)\b/i,
  /@import|<!entity|<\?(?!xml[\s?])|expression\s*\(|-moz-binding|behavior\s*:|(?:javascript|vbscript):/i,
  /attributename\s*=\s*["']?\s*(?:[^\s"'>:]+:)?(?:href|src)\b/i,
  /(?:-webkit-)?image-set\s*\(/i,
  // A CSS escape or a character reference can spell `url(` or `import` past the patterns above, and no real icon needs one.
  /\\|&#/
]

/**
 * How many things in its own file an SVG may name (`href="#a"`, `url(#a)`). A name is an edge along which one drawing is repeated inside
 * another, and the work of drawing grows as the product of the repeats along a chain of them, so a bound on the edges is a bound on
 * the work: with this many, the product stays in the hundreds, whatever the size of the file.
 */
export const MAX_FRAGMENT_REFERENCES = 16

/** The elements that draw their content again for each element that names them, and that may name others in turn: a file with one is refused, whatever its size. */
const SVG_FANOUT = /<\s*(?:[^\s<>/:="']+:)?(?:pattern|filter|mask|marker|image)\b/i

/** What names something in the file: a link to a fragment, or a `url()` of one. */
const SVG_REFERENCE = /(?:\b(?:href|src)\s*=\s*["']\s*#|url\s*\(\s*["']?\s*#)/gi

/** The opening of a style sheet; everything after it is read for a name, in one pass, so the work stays linear in the size of the file. */
const SVG_STYLE_OPEN = /<\s*(?:[^\s<>/:="']+:)?style\b/i

/**
 * Whether drawing `svg` could take more work than a picture the size of an icon needs. The vetting of what it may hold (`SVG_ACTIVE`) lets it name
 * shapes of its own, and a chain of such names repeats a drawing inside a drawing: ten groups of ten `<use>` make ten billion shapes in two KiB.
 * A style sheet that names a shape is refused outright, because one rule names it for every element the selector matches, which no count of the
 * text can bound.
 */
function svgTooComplex (svg: string): boolean {
  if (SVG_FANOUT.test(svg)) return true
  const opened = svg.search(SVG_STYLE_OPEN)
  if (opened >= 0 && /url\s*\(/i.test(svg.slice(opened))) return true
  return (svg.match(SVG_REFERENCE) ?? []).length > MAX_FRAGMENT_REFERENCES
}

/** The text of an SVG, or undefined when it is not UTF-8. */
function svgText (bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}

/** The bytes a mark is compared by: an SVG without its whitespace, anything else as it is. */
export function digestOf (bytes: Uint8Array): string {
  const text = sniffImageType(bytes) === 'image/svg+xml' ? svgText(bytes) : undefined
  const canonical = text === undefined ? bytes : new TextEncoder().encode(text.replace(/\s+/g, ''))
  return createHash('sha256').update(canonical).digest('hex')
}

/**
 * The `data:` URL `bytes` may be drawn as, or why not. Never a type the contract does not name, never a file over the
 * contract's size (`maxBytes`: an icon's, or the larger one a package's picture is given), never an SVG that holds anything active or could take more work to draw than an icon needs, never a bitmap
 * too large to decode.
 */
export function vetIcon (bytes: Uint8Array, maxBytes: number = INTEGRATION_LIMITS.iconBytes): IconVerdict {
  if (bytes.byteLength > maxBytes) return refuse('too-large')
  const type = sniffImageType(bytes)
  if (type === null || !DRAWN.has(type)) return refuse('not-an-image')
  if (type === 'image/svg+xml') {
    const text = svgText(bytes)
    if (text === undefined) return refuse('not-an-image')
    if (SVG_ACTIVE.some((pattern) => pattern.test(text))) return refuse('active-content')
    if (svgTooComplex(text)) return refuse('too-complex')
  } else if (type === 'image/png' ? !sizeOk(pngSize(bytes)) : type === 'image/webp' ? !sizeOk(webpSize(bytes)) : !icoSizeOk(bytes)) {
    return refuse('too-many-pixels')
  }
  const url = toDataUrl(bytes)
  return url === null ? refuse('not-an-image') : { ok: true, url, digest: digestOf(bytes) }
}

/** What `text` draws as, cut into words: its skeleton (Unicode's table of lookalikes) without accents, in lower case, cut at anything that is not a letter or a digit. */
const wordsDrawn = (text: string): string[] => skeletonOf(text).replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '')

/** A modifier letter, or an ordinal indicator: a raised letter that compatibility folding spells as a plain one. */
const RAISED_LETTER = /[\p{Lm}\u00aa\u00ba]/u

/** A symbol, a punctuation mark or a space. */
const SYMBOL_OR_SPACE = /[\p{S}\p{P}\p{Z}]/u

const lettersIn = (text: string): number => text.match(/\p{L}/gu)?.length ?? 0

/**
 * `text` with each mark that compatibility folding would spell out in letters made a space. "Ledger" and a trade mark sign fold to "LedgerTM", and a raised "M" to "M",
 * so folded first they stick to the word before them and make another one. A symbol that folds to one letter (a circled "H") is that letter, and
 * one that folds to a symbol or a space (a full-width bar to "|") stays for the table of lookalikes to read.
 */
function cutAtMarks (text: string): string {
  return Array.from(text, (char) => {
    const raised = RAISED_LETTER.test(char)
    if (!raised && !SYMBOL_OR_SPACE.test(char)) return char
    const folded = char.normalize('NFKC')
    return folded !== char && lettersIn(folded) >= (raised ? 1 : 2) ? ' ' : char
  }).join('')
}

/** Where a name written without spaces changes word: a lower-case letter before a capital, the last capital of a run before a capitalised word, and a letter beside a digit. */
const WORD_EDGES = /(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/gu

/**
 * The table is case-sensitive (a capital I reads as an l), so a name is read as it is and in lower case, and either reading may be the one a person
 * sees. Its words are cut before the case is folded away, so "LedgerConnect" has the word "ledger" as "Ledger Connect" does. A name is also read
 * with and without the cut at marks, so a raised letter that stands for a letter of the name ("Helⁱos") still reads as that letter, and an invisible
 * character between two parts never joins them.
 */
const readingsOf = (name: string): string[][] => {
  const shown = name.replace(/\p{Default_Ignorable_Code_Point}/gu, '')
  return [shown, cutAtMarks(shown)].flatMap((source) => {
    const typed = source.normalize('NFKC').replace(WORD_EDGES, ' ')
    return [wordsDrawn(typed), wordsDrawn(typed.toLowerCase())]
  })
}

/**
 * Every name `name` could be taken for: what it draws as, and what each run of its words draws as, in either reading. A run of words joins
 * them with nothing between, so "Led ger" and "L.e.d.g.e.r Pro" hold "ledger" as "Ledger Connect" does. A word ends at anything that is not
 * a letter or a digit once the table has read the name, so "Lens" holds no "ens", and a "|" that draws as an "l" is one. A trade mark, a raised
 * letter, a change of case and a digit also end a word, so "Ledger" and a trade mark sign, "LedgerConnect" and "UniswapV4" hold "ledger" and "uniswap".
 */
function namesWithin (name: string): ReadonlySet<string> {
  const within = new Set<string>()
  for (const words of readingsOf(name)) {
    for (let from = 0; from < words.length; from++) {
      let run = ''
      for (let to = from; to < words.length; to++) {
        run += words[to]
        within.add(run)
      }
    }
  }
  return within
}

/**
 * What the build's own packages look like, read from the files the build carries for them: the names their manifests and declarations carry, and the digest (as `digestOf` takes it)
 * of each icon and picture they ship. It stands for every package the build lists, whether or not the person still holds a row of it.
 */
export interface ShippedLook {
  readonly names: readonly string[]
  readonly marks: readonly string[]
  /** The services a package's own mark stands for: the stem of an icon or picture file a package ships (`ownMarkWords`) that the package's own name holds. */
  readonly words?: readonly string[]
}

/** The names an installed integration may not carry beside its own icon: `whole` holds the ones it may not equal, `words` the ones it may not hold as a word or a run of words either, `marks` the digests of the marks a package ships. */
export interface BuiltInNames {
  readonly whole: ReadonlySet<string>
  readonly words: ReadonlySet<string>
  readonly marks: ReadonlySet<string>
}

/** The stem of each mark file the build bundles: the name of the service the mark stands for. */
const MARK_STEMS: readonly string[] = Object.keys(BUILTIN_MARK_FILES).map((file) => file.replace(/\.[^.]+$/, ''))

/**
 * The services a bundled mark stands for that the build itself ships: the stem of each bundled mark's file (`ledger` of `ledger.png`) that a name of `shippedNames` holds as a word
 * ("Ledger Live path") or a run of words ("Acme Pay" holds `acmepay`), whichever letters draw it. They are read as the marks core draws beside its own rows are (`builtInNamesOf`'s `markIds`): a name that holds one as a word does
 * not draw its own icon. A bundled mark that no name the build ships holds stands for nothing the build ships, so an integration of that service keeps its own icon.
 */
export function shippedMarkWords (shippedNames: readonly string[]): string[] {
  return heldStems(shippedNames, MARK_STEMS)
}

/** The ones of `stems` that a name of `names` holds as a word or as a run of words ("AcmePay" and "Acme Pay" hold `acmepay`), whichever letters draw it. */
function heldStems (names: readonly string[], stems: readonly string[]): string[] {
  const held = new Set(names.flatMap((name) => [...namesWithin(name)]).map(asciiLookalikeFold))
  return stems.filter((stem) => held.has(asciiLookalikeFold(stem)))
}

/**
 * The services a package's own mark stands for: the stem of each icon or picture file the package ships (`acme` of `icons/acme.png`) that the package's own name, the manifest's, holds as a word.
 * A package named for the service whose mark it carries is read as the marks the build bundles are (`shippedMarkWords`). A file named for one integration the package offers and not for
 * the package (`beta.png` of a package called "Default feeds") is no word, and neither is a file named for nothing (`icon.png`).
 */
export function ownMarkWords (packageName: string, iconPaths: ReadonlyArray<string | undefined>): string[] {
  const stems = [...new Set(iconPaths.flatMap((path) => path === undefined ? [] : [(path.split('/').pop() ?? '').replace(/\.[^.]+$/, '').toLowerCase()]).filter((stem) => stem !== ''))]
  return heldStems([packageName], stems)
}

const keysOf = (names: Iterable<string>): string[] => [...names].flatMap((name) => readingsOf(name).map((words) => asciiLookalikeFold(words.join('')))).filter((key) => key !== '')

/**
 * The names an installed integration may not carry beside its own icon, each as it draws. A built-in row's name is a title that ordinary words
 * share ("Account", "Names", "Torrent"), so only a name that draws as the whole of it is refused; the services the marks stand for are refused
 * as a word or a run too. The names the build's packages carry (`shipped`) are held as a built-in row's are, to the whole of the name: a package's name is a title
 * too ("Acme"), so "Acme Price Feed" is no one's lookalike, and "Acme" with a Cyrillic letter in it is. The marks they ship are refused byte for byte, as the build's own are.
 */
export function builtInNamesOf (builtIns: readonly { readonly name: string }[], markIds: Iterable<string>, shipped?: ShippedLook): BuiltInNames {
  return {
    whole: new Set(keysOf([...builtIns.map((row) => row.name), ...shipped?.names ?? []])),
    words: new Set(keysOf(markIds)),
    marks: new Set(shipped?.marks)
  }
}

/**
 * Whether drawing `digest` beside `name` would put a built-in's identity on an installed integration: its icon is a built-in's mark, or its name
 * draws as a built-in's, or holds the name of a service a mark stands for as a word. The icon is not judged by how it looks: a mark with one byte
 * changed has another digest, so it is the name that has to stand in the way.
 */
export function takesBuiltInPlace (name: string, digest: string, builtIn: BuiltInNames): boolean {
  if (BUILTIN_MARK_DIGESTS.has(digest) || builtIn.marks.has(digest)) return true
  const named = (key: string): boolean => builtIn.words.has(asciiLookalikeFold(key)) || isBuiltinSourceName(key)
  if (keysOf([name]).some((key) => builtIn.whole.has(key) || named(key))) return true
  for (const key of namesWithin(name)) {
    if (named(key)) return true
  }
  return false
}
