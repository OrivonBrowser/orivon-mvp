// What an inspection asks and what it answers, as rules with no Electron in them: the bounds on both, the options a caller may give, the
// address of the page inside the folder, and the record the caller gets back. `IPFS_0_2`'s `previewInspect` states the same bounds in the
// standard, which refuses a call that breaks them, so the numbers here are the standard's and a unit test holds the two together.

import { previewOrigin } from './preview-rules.js'

/** The bounds of an inspection: what a caller may ask, and what the answer may hold. */
export const INSPECT_LIMITS = {
  width: { min: 320, max: 1920, default: 1280 },
  height: { min: 200, max: 1440, default: 800 },
  settleMs: { min: 0, max: 5000, default: 1500 },
  pathChars: 1024,
  errors: 20,
  consoleLines: 30,
  loads: 30,
  messageChars: 500,
  sourceChars: 200,
  loadPathChars: 300,
  reasonChars: 200,
  titleChars: 300,
  textChars: 16_384,
  /** How much of a page's text and title the view reads at all, so that a page with a huge body does not send megabytes before the answer is cut: the text is tidied after, which only shortens it. */
  readTextChars: 32_768,
  readTitleChars: 1_024,
  /** The most bytes of the picture in the answer. */
  imageBytes: 262_144,
  /** The longest side of the picture in the answer, in pixels. */
  imageSide: 2048,
  /** The page is cut past this many CSS pixels on a side and this many in all when the whole page is asked for. */
  fullPageSide: 4096,
  fullPageArea: 8_000_000,
  /** A folder handed in as a CAR: the most bytes (what one chunk of an import holds) and blocks it may have. */
  carBytes: 983_040,
  carBlocks: 4096,
  /** The time an inspection takes at most, whatever the call has left: load, wait and picture together. */
  totalMs: 24_000,
  /** What is left of the call's time for the answer to travel in. */
  marginMs: 3_000
} as const

/**
 * What every document an inspection serves is also told to be: sandboxed, with scripts, its own origin and forms, and none of the modal dialogs,
 * popups or downloads. A page nobody sees cannot be allowed to put anything on the person's screen, and `window.print()` goes to the operating
 * system's print dialog, which the view's own dialogs setting does not cover; a sandboxed document has Blink ignore it, and every other
 * modal, before any code of the platform runs. The origin stays the page's own so that its storage and workers behave as on the published site.
 */
export const INSPECT_SANDBOX = 'sandbox allow-scripts allow-same-origin allow-forms'

/** The headers of an answer to an inspection's page: the preview's policy with the sandbox added to it. */
export function inspectionHeaders (headers: Readonly<Record<string, string>>): Record<string, string> {
  const name = Object.keys(headers).find((key) => key.toLowerCase() === 'content-security-policy')
  if (name === undefined) return { ...headers, 'content-security-policy': INSPECT_SANDBOX }
  return { ...headers, [name]: `${headers[name] as string}; ${INSPECT_SANDBOX}` }
}

export interface InspectPlan {
  /** The file of the folder to open, with no leading slash; undefined for the folder's index. A trailing slash is kept. */
  readonly path: string | undefined
  readonly width: number
  readonly height: number
  readonly fullPage: boolean
  readonly settleMs: number
}

const OPTION_NAMES = new Set(['path', 'width', 'height', 'fullPage', 'settleMs'])
const PATH_FORBIDDEN = /[\\\x00-\x1f\x7f?#]/

/** The segments of a path of the folder, joined; undefined for a path no file can have: an empty segment, a dot segment or a character a path never holds. */
export function normalizeInspectPath (path: string): { readonly path: string | undefined } | undefined {
  if (path.length > INSPECT_LIMITS.pathChars) return undefined
  const trimmed = path.startsWith('/') ? path.slice(1) : path
  if (trimmed === '') return { path: undefined }
  const segments = trimmed.split('/')
  for (const [at, segment] of segments.entries()) {
    if (segment === '' && at === segments.length - 1) continue
    if (segment === '' || segment === '.' || segment === '..' || PATH_FORBIDDEN.test(segment)) return undefined
  }
  return { path: trimmed }
}

function whole (value: unknown, bounds: { readonly min: number, readonly max: number, readonly default: number }): number | undefined {
  if (value === undefined) return bounds.default
  return Number.isSafeInteger(value) && (value as number) >= bounds.min && (value as number) <= bounds.max ? value as number : undefined
}

/** The plan for the options of a call, or undefined when they break a bound: the standard refuses those calls first, so this is the second look. */
export function planInspection (options: unknown): InspectPlan | undefined {
  if (options !== undefined && (typeof options !== 'object' || options === null || Array.isArray(options))) return undefined
  const given = (options ?? {}) as Record<string, unknown>
  if (Object.keys(given).some((name) => !OPTION_NAMES.has(name))) return undefined
  const width = whole(given['width'], INSPECT_LIMITS.width)
  const height = whole(given['height'], INSPECT_LIMITS.height)
  const settleMs = whole(given['settleMs'], INSPECT_LIMITS.settleMs)
  if (width === undefined || height === undefined || settleMs === undefined) return undefined
  if (given['fullPage'] !== undefined && typeof given['fullPage'] !== 'boolean') return undefined
  const path = given['path'] === undefined ? { path: undefined } : typeof given['path'] === 'string' ? normalizeInspectPath(given['path']) : undefined
  if (path === undefined) return undefined
  return { path: path.path, width, height, fullPage: given['fullPage'] === true, settleMs }
}

/** The address the page opens at: a file of the folder, each segment encoded, on the host the folder has when it is published. */
export function inspectUrl (cid: string, path: string | undefined): string {
  const origin = previewOrigin(cid)
  if (path === undefined) return `${origin}/`
  return `${origin}/${path.split('/').map(encodeURIComponent).join('/')}`
}

/** The time an inspection may take given what the call has left: never more than the total, and always some. */
export function inspectionBudgetMs (callLeftMs: number): number {
  return Math.max(1_000, Math.min(INSPECT_LIMITS.totalMs, Math.floor(callLeftMs) - INSPECT_LIMITS.marginMs))
}

export type InspectionStatus = 'loaded' | 'failed' | 'timeout' | 'crashed'

export interface InspectedError { readonly message: string, readonly source: string, readonly line: number }
export interface InspectedConsole { readonly level: 'warning' | 'error', readonly message: string, readonly source: string, readonly line: number }
export interface InspectedLoad { readonly path: string, readonly reason: string }

/** The picture of the page as it goes in the answer. */
export interface InspectedPicture {
  readonly bytes: Uint8Array
  readonly mediaType: 'image/png' | 'image/jpeg'
  readonly width: number
  readonly height: number
  readonly cut: boolean
}

/** What `previewInspect` and `previewInspectFolder` answer. The picture is absent when none could be made. */
export interface InspectionResult {
  readonly status: InspectionStatus
  readonly title: string
  readonly errors: readonly InspectedError[]
  readonly console: readonly InspectedConsole[]
  readonly loads: readonly InspectedLoad[]
  /** How many lines of errors, console and loads the bounds left out. */
  readonly omitted: number
  readonly text: string
  readonly textCut: boolean
  readonly screenshot?: Uint8Array
  readonly mediaType?: 'image/png' | 'image/jpeg'
  readonly width?: number
  readonly height?: number
  /** The page was taller or wider than a whole-page picture holds, and only its top left is in it. */
  readonly cut?: boolean
}

/** What the session of an inspection tells of what happened to its requests, and what the view tells of the page; the collector (`preview-inspect-collect.ts`) is the one that listens. */
export interface InspectWatcher {
  /** A request that leaves the folder, turned away by the session. */
  blockedRequest: (url: string) => void
  /** A file of the folder answered with `status`. */
  answered: (url: string, status: number) => void
  /** A line the page wrote to its console, an uncaught error among them. */
  console: (level: 'info' | 'warning' | 'error' | 'debug', message: string, sourceId: string, line: number) => void
  /** A load that failed before any answer: its address and the browser's words for why. */
  loadFailed: (url: string, words: string, mainFrame: boolean) => void
  /** The answer's status for the page's own document. */
  documentStatus: (status: number) => void
  /** The page's renderer ended. */
  crashed: () => void
}

/** Text with no control character but a line break and a tab, cut at `max` characters at the end of a whole character. */
export function boundedText (text: string, max: number): { readonly text: string, readonly cut: boolean } {
  const clean = text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ')
  if (clean.length <= max) return { text: clean, cut: false }
  const end = clean.charCodeAt(max - 1) >= 0xd800 && clean.charCodeAt(max - 1) <= 0xdbff ? max - 1 : max
  return { text: clean.slice(0, end), cut: true }
}

/** The visible text of a page tidied for reading: no trailing spaces, no run of blank lines. */
export function tidyText (text: string): string {
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}
