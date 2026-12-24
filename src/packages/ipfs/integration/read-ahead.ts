// The files a document names, read before the page asks for them: the blocks land in the mount's own memory, where the page's read finds them or joins the read under way.
import { contentTypeFor } from '../../../loader/serve/content-type.js'
import { pathSegments } from '../../../protocols/resolution/path-segments.js'
import type { IpfsSite } from '../library/gatherer.js'

/** The bounds of one mount, and why: `DESIGN.md`, "Reading ahead". */
const MAX_FILES = 128
const MAX_BYTES = 8 * 1024 * 1024
const MAX_AT_ONCE = 12
const MAX_FILE_BYTES = 1024 * 1024
const MAX_ROUNDS = 3
const LIFETIME_MS = 20_000

export type AheadSite = Pick<IpfsSite, 'open'>

/** What a read of a file answered. */
export interface ReadAnswer {
  readonly status: number
  readonly headers: ReadonlyArray<{ readonly name: string, readonly value: string }>
  readonly bytes: Uint8Array
  readonly end: boolean
  readonly listing?: boolean
}

export interface ReadAhead {
  /** Told of a read from the start of the file at `path`: when it answered the whole of a page, a style or a script, the files it names are read. */
  readonly read: (path: string, answer: ReadAnswer) => void
  readonly stop: () => void
}

type Kind = 'html' | 'css' | 'js'

function kindOf (type: string): Kind | undefined {
  const mime = type.split(';', 1)[0]!.trim().toLowerCase()
  if (mime === 'text/html') return 'html'
  if (mime === 'text/css') return 'css'
  return /^(?:text|application)\/(?:x-)?(?:java|ecma)script$/.test(mime) ? 'js' : undefined
}

// Every expression here runs on a site's text and takes linear time: no two repetitions beside each other take the same characters.
const TAG = /<(script|img|link|base)\b([^<>]*)>/gi
const ATTRIBUTE = /([^\s"'=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g
const CSS_URL = /url\(\s*(?:"([^"\n]*)"\s*\)|'([^'\n]*)'\s*\)|([^\s"'()]+)\s*\))/gi
const CSS_IMPORT = /@import\s+(?:"([^"\n]*)"|'([^'\n]*)')/gi
const JS_IMPORT = /\b(?:from|import)\s*(?:\(\s*)?(?:"([^"\\\n]*)"|'([^'\\\n]*)')/g
const LINK_RELS = ['stylesheet', 'modulepreload', 'preload', 'icon']

/** The addresses written in a page, found as they are asked for. */
function * inPage (text: string): Generator<string> {
  for (const [, tag, rest] of text.matchAll(TAG)) {
    const attributes = new Map<string, string>()
    for (const [, name, double, single, bare] of rest!.matchAll(ATTRIBUTE)) attributes.set(name!.toLowerCase(), double ?? single ?? bare ?? '')
    const element = tag!.toLowerCase()
    // Every address after a base one would be read against it, so none is taken.
    if (element === 'base') {
      if (attributes.has('href')) return
      continue
    }
    if (element === 'link' && !(attributes.get('rel') ?? '').toLowerCase().split(/\s+/).some((rel) => LINK_RELS.includes(rel))) continue
    const address = attributes.get(element === 'link' ? 'href' : 'src')
    if (address !== undefined) yield address
  }
}

function * captured (text: string, pattern: RegExp): Generator<string> {
  for (const match of text.matchAll(pattern)) yield match[1] ?? match[2] ?? match[3] ?? ''
}

function * writtenIn (kind: Kind, text: string): Generator<string> {
  if (kind === 'html') yield * inPage(text)
  else if (kind === 'css') {
    yield * captured(text, CSS_URL)
    yield * captured(text, CSS_IMPORT)
  } else {
    // A name with no `./`, `../` or `/` is a module's name, which no address of this site answers.
    for (const name of captured(text, JS_IMPORT)) if (/^\.{0,2}\//.test(name)) yield name
  }
}

/** The path on the same site that `address`, written in the file at `base`, names. */
function sitePath (address: string, base: string): string | undefined {
  const written = address.trim()
  if (written === '' || /^[a-z][a-z0-9+.-]*:/i.test(written) || /^[/\\]{2}/.test(written)) return undefined
  const from = `https://site.invalid${base}`
  if (!URL.canParse(written, from)) return undefined
  const url = new URL(written, from)
  if (url.protocol !== 'https:' || url.host !== 'site.invalid' || pathSegments(url.pathname) === undefined) return undefined
  return url.pathname
}

/** The paths of the same site that the text of the file at `path` loads and `fresh` takes, each once: at the `most`th nothing further is looked for or resolved. */
export function namedIn (kind: Kind, path: string, text: string, most = MAX_FILES, fresh: (path: string) => boolean = () => true): string[] {
  const found = new Set<string>()
  if (most <= 0) return []
  for (const address of writtenIn(kind, text)) {
    const named = sitePath(address, path)
    if (named === undefined || found.has(named) || !fresh(named)) continue
    found.add(named)
    if (found.size >= most) break
  }
  return [...found]
}

async function drain (body: AsyncIterable<Uint8Array>, keep: boolean): Promise<string> {
  const decoder = new TextDecoder()
  let text = ''
  for await (const part of body) if (keep) text += decoder.decode(part, { stream: true })
  return text + decoder.decode()
}

export function createReadAhead (site: AheadSite): ReadAhead {
  const ending = new AbortController()
  /** Every path queued or read by the page: each is read ahead once. */
  const known = new Set<string>()
  const looked = new Set<string>()
  /** The round each file read ahead was found in. */
  const rounds = new Map<string, number>()
  const waiting: string[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let files = 0
  let bytes = 0
  let running = 0
  let full = false

  const stop = (): void => {
    clearTimeout(timer)
    waiting.length = 0
    ending.abort()
  }

  const look = (path: string, type: string, text: () => string): void => {
    const kind = kindOf(type)
    const round = rounds.get(path) ?? 1
    if (kind === undefined || round >= MAX_ROUNDS || looked.has(path) || looked.size > MAX_FILES || full || files >= MAX_FILES || ending.signal.aborted) return
    looked.add(path)
    for (const next of namedIn(kind, path, text(), MAX_FILES - files, (named) => !known.has(named))) {
      known.add(next)
      rounds.set(next, round + 1)
      waiting.push(next)
      files++
    }
    if (waiting.length === 0) return
    timer ??= setTimeout(stop, LIFETIME_MS)
    pump()
  }

  const fetchOne = async (path: string): Promise<void> => {
    const file = await site.open(path, undefined, ending.signal, undefined, undefined, true)
    if (ending.signal.aborted || (file.status ?? 200) !== 200 || file.location !== undefined || file.listing === true || file.size > MAX_FILE_BYTES) return
    if (bytes + file.size > MAX_BYTES) {
      full = true
      waiting.length = 0
      return
    }
    bytes += file.size
    const type = file.headers?.['content-type'] ?? file.contentType ?? contentTypeFor(file.servedPath)
    const scanned = kindOf(type) !== undefined && (rounds.get(path) ?? 1) < MAX_ROUNDS && files < MAX_FILES
    const text = await drain(file.body, scanned)
    if (scanned) look(path, type, () => text)
  }

  const pump = (): void => {
    while (!ending.signal.aborted && running < MAX_AT_ONCE && waiting.length > 0) {
      const path = waiting.shift()!
      running++
      // A read ahead that fails is nobody's failure: the page's own read of the file asks for it, and says what it finds.
      void fetchOne(path).catch(() => {}).finally(() => {
        running--
        pump()
      })
    }
  }

  return {
    read: (path, answer) => {
      if (answer.status !== 200 || !answer.end || answer.listing === true) return
      known.add(path)
      if (answer.bytes.length > MAX_FILE_BYTES) return
      look(path, answer.headers.find((header) => header.name === 'content-type')?.value ?? '', () => new TextDecoder().decode(answer.bytes))
    },
    stop
  }
}
