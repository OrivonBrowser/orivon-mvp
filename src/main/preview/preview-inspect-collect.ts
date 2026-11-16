// What an inspection hears while a page runs, and the record it makes of it: the lines the page's console writes, the files it asked for
// that were not answered, the requests the session turned away, how its document ended. Nothing here knows Electron: the view and the
// session call these methods, so what is kept, cut and left out is a unit test. Every line is bounded, a repeated one is told once, and
// a line the bounds leave out is counted, never silently dropped.

import { INSPECT_LIMITS, boundedText, tidyText } from './preview-inspect-rules.js'
import type { InspectWatcher, InspectedConsole, InspectedError, InspectedLoad, InspectedPicture, InspectionResult, InspectionStatus } from './preview-inspect-rules.js'
import { previewHost } from './preview-rules.js'

const UNCAUGHT = /^Uncaught\b/
/** The browser's words for a request its policy refused, in its older wording and its newer: the first thing in single quotes is the address. */
const REFUSED = /^[A-Z][A-Za-z ]*[a-z] '([^']+)'(?: because it)? violates the following Content Security Policy directive/
/** The browser's second line for the same refusal when a script's `fetch` is what was refused: the first line names the address. */
const REFUSED_AGAIN = /^Fetch API cannot load .* violates the document's Content Security Policy\.$/
/** A line written by the browser's own scripts, such as its security warning for a page, which would read as if the page wrote it. */
const BROWSERS_OWN = /^node:/
/** The browser's warning, on every document, about the sandbox an inspected page is given (scripts and its own origin together): it says nothing of the page. */
const OWN_SANDBOX = /^An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing\.?$/
/** The browser's own line for a failed load: the load is told where it was answered, with a reason, so this line is not told again. */
const RESOURCE_FAILED = /^Failed to load resource\b/

const REASONS: Readonly<Record<number, string>> = {
  403: 'the preview turned it away',
  404: 'no such file in this folder',
  405: 'a preview answers GET and HEAD only',
  410: 'the files are no longer kept on this computer',
  413: 'too large to show in a preview',
  500: 'could not be read',
  502: 'does not match its content id'
}

export const NO_NETWORK = 'the preview has no network'

/** What an address shows to a reader: a file of the folder by its path, anything else by its host and path, with no query, credential or inline data. */
export function shownAddress (url: string, host: string): string {
  if (url.startsWith('data:')) return 'data: address'
  if (url.startsWith('blob:')) return 'blob: address'
  try {
    const parsed = new URL(url)
    const path = parsed.host === host ? parsed.pathname : `${parsed.host}${parsed.pathname}`
    return boundedText(path, INSPECT_LIMITS.loadPathChars).text
  } catch {
    return boundedText(url, INSPECT_LIMITS.loadPathChars).text
  }
}

export interface Collected {
  readonly errors: readonly InspectedError[]
  readonly console: readonly InspectedConsole[]
  readonly loads: readonly InspectedLoad[]
  readonly omitted: number
  /** The status the page's own document was answered with, when it was. */
  readonly documentStatus: number | undefined
  /** The page's own document failed to load at all. */
  readonly documentFailed: boolean
  readonly crashed: boolean
}

export class InspectionCollector implements InspectWatcher {
  readonly #host: string
  readonly #errors: InspectedError[] = []
  readonly #console: InspectedConsole[] = []
  readonly #loads: InspectedLoad[] = []
  readonly #told = new Set<string>()
  #omitted = 0
  #documentStatus: number | undefined
  #documentFailed = false
  #crashed = false

  constructor (cid: string) {
    this.#host = previewHost(cid)
  }

  /** Keeps `line` once, in `list` when it has room, and counts it as left out when it has not. */
  #keep<T>(list: T[], limit: number, line: T, key: string): void {
    if (this.#told.has(key)) return
    this.#told.add(key)
    if (list.length < limit) list.push(line)
    else this.#omitted += 1
  }

  #load (url: string, reason: string): void {
    const path = shownAddress(url, this.#host)
    const why = boundedText(reason, INSPECT_LIMITS.reasonChars).text
    this.#keep(this.#loads, INSPECT_LIMITS.loads, { path, reason: why }, `load|${path}|${why}`)
  }

  #ownAddress (url: string): boolean {
    try {
      return new URL(url).host === this.#host
    } catch {
      return false
    }
  }

  blockedRequest (url: string): void {
    this.#load(url, NO_NETWORK)
  }

  answered (url: string, status: number): void {
    if (status < 400) return
    this.#load(url, REASONS[status] ?? `answered ${String(status)}`)
  }

  console (level: 'info' | 'warning' | 'error' | 'debug', message: string, sourceId: string, line: number): void {
    if (level !== 'warning' && level !== 'error') return
    if (RESOURCE_FAILED.test(message) || REFUSED_AGAIN.test(message) || OWN_SANDBOX.test(message) || BROWSERS_OWN.test(sourceId)) return
    const refused = REFUSED.exec(message)?.[1]
    if (refused !== undefined) {
      this.#load(refused, this.#ownAddress(refused) ? 'the preview\'s policy turned it away' : NO_NETWORK)
      return
    }
    const source = shownAddress(sourceId, this.#host)
    const words = boundedText(message, INSPECT_LIMITS.messageChars).text
    const at = Number.isSafeInteger(line) && line > 0 ? line : 0
    if (UNCAUGHT.test(message)) {
      this.#keep(this.#errors, INSPECT_LIMITS.errors, { message: words, source, line: at }, `error|${words}|${source}|${String(at)}`)
      return
    }
    this.#keep(this.#console, INSPECT_LIMITS.consoleLines, { level, message: words, source, line: at }, `console|${level}|${words}|${source}|${String(at)}`)
  }

  loadFailed (url: string, words: string, mainFrame: boolean): void {
    if (mainFrame) this.#documentFailed = true
    this.#load(url, words)
  }

  documentStatus (status: number): void {
    this.#documentStatus = status
  }

  crashed (): void {
    this.#crashed = true
  }

  collected (): Collected {
    return {
      errors: this.#errors,
      console: this.#console,
      loads: this.#loads,
      omitted: this.#omitted,
      documentStatus: this.#documentStatus,
      documentFailed: this.#documentFailed,
      crashed: this.#crashed
    }
  }
}

/** What the view read of the page, apart from what it heard. */
export interface PageReading {
  readonly title: string
  readonly text: string
  /** The page did not finish loading, or the view did not answer, in the time given. */
  readonly timedOut: boolean
  /** The page had more text than the view reads at all: what is here is the start of it. */
  readonly more?: boolean
}

/** How the page's load ended, from what was heard and what was read. A renderer that ended wins, then a clock that ran out, then a document that was not served. */
export function statusOf (heard: Collected, timedOut: boolean): InspectionStatus {
  if (heard.crashed) return 'crashed'
  if (timedOut) return 'timeout'
  if (heard.documentFailed || (heard.documentStatus !== undefined && heard.documentStatus >= 400)) return 'failed'
  return 'loaded'
}

/** The answer of `previewInspect`: what was heard and read, within the bounds the standard states. */
export function shapeInspection (heard: Collected, page: PageReading | undefined, picture: InspectedPicture | undefined): InspectionResult {
  const text = boundedText(tidyText(page?.text ?? ''), INSPECT_LIMITS.textChars)
  return {
    status: statusOf(heard, page?.timedOut ?? true),
    title: boundedText((page?.title ?? '').replace(/\s+/g, ' ').trim(), INSPECT_LIMITS.titleChars).text,
    errors: heard.errors,
    console: heard.console,
    loads: heard.loads,
    omitted: heard.omitted,
    text: text.text,
    textCut: text.cut || page?.more === true,
    ...(picture === undefined ? {} : { screenshot: picture.bytes, mediaType: picture.mediaType, width: picture.width, height: picture.height, cut: picture.cut })
  }
}
