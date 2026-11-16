// What a preview's address answers. A request is for one file of the content the preview shows, read from the space of the site that
// asked for the preview (or, for an inspection of a folder handed in, from that folder's blocks in memory) and from nowhere else; a
// request for any other address, host or method gets a page that says so. Pure over the two things a preview needs from the browser
// (read a file, ask whether the content is still kept), so every refusal is a unit test.

import { contentTypeFor } from '../../loader/serve/content-type.js'
import type { CodeFailure } from '../../protocols/verifier-host/protocol.js'
import { previewHost } from './preview-rules.js'

/** The policy every answer of a preview carries. `connect-src 'none'` stops script from asking for anything (fetch, XHR, WebSocket, EventSource, beacons, WebTransport), and every other source is the preview's own files or an address the page made for itself; the session confines whatever a policy cannot name (WebRTC, resource hints). */
export const PREVIEW_CSP = [
  'treat-as-public-address',
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "connect-src 'none'",
  "frame-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'self'"
].join('; ')

/** Fetched files of one preview are small enough to hold; a file past what a read of code returns is told so. */
export type FileAnswer =
  | { readonly ok: true, readonly bytes: Uint8Array, readonly servedPath?: string, readonly contentType?: string }
  | { readonly ok: false, readonly failure: CodeFailure }

export interface ServedContent {
  readonly cid: string
  /** The file at `path` (no leading slash; undefined for the root) of the content, as the host read it. */
  readonly read: (path: string | undefined, signal: AbortSignal) => Promise<FileAnswer>
  /** Whether the site still keeps the content on this computer. A preview whose content is gone shows nothing more. */
  readonly kept: (signal: AbortSignal) => Promise<boolean>
}

export interface PreviewRequest {
  readonly url: string
  readonly method: string
}

export interface PreviewReply {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: Uint8Array | string
  /** What the answer was, for the preview's own count: a file served, or a request that was turned away. */
  readonly outcome: 'served' | 'refused' | 'missing'
}

const BASE_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': PREVIEW_CSP,
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin'
}

function page (status: number, outcome: PreviewReply['outcome'], words: string, extra: Readonly<Record<string, string>> = {}): PreviewReply {
  const body = `<!doctype html><meta charset="utf-8"><title>Preview</title><body style="font:16px system-ui,sans-serif;margin:2em;color:#444"><p>${words}</p>`
  return { status, outcome, headers: { ...BASE_HEADERS, 'content-type': 'text/html; charset=utf-8', ...extra }, body }
}

/** The path of a request as the host reads a path: each segment decoded, `path` undefined for the root. Undefined for a path no file of the content can have: an empty, dot or slash-bearing segment, or text that is not a valid encoding. */
export function pathOfRequest (pathname: string): { readonly path: string | undefined } | undefined {
  const segments = pathname.split('/').slice(1)
  const decoded: string[] = []
  for (const [at, segment] of segments.entries()) {
    if (segment === '' && at === segments.length - 1) continue
    try {
      const text = decodeURIComponent(segment)
      if (text === '' || text === '.' || text === '..' || /[/\\\x00-\x1f\x7f?#]/.test(text)) return undefined
      decoded.push(text)
    } catch {
      return undefined
    }
  }
  return { path: decoded.length === 0 ? undefined : decoded.join('/') }
}

const NOT_IN_PREVIEW = 'That address is not a file of this preview. A preview shows only the files of the folder, and nothing else is loaded into it.'

/** Answers one request of a preview. Never throws: a read that fails is a page that says what could not be read. */
export async function servePreview (request: PreviewRequest, content: ServedContent, signal: AbortSignal): Promise<PreviewReply> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return page(405, 'refused', NOT_IN_PREVIEW, { allow: 'GET, HEAD' })
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return page(400, 'refused', NOT_IN_PREVIEW)
  }
  if (url.protocol !== 'https:' || url.host !== previewHost(content.cid) || url.username !== '' || url.password !== '') return page(403, 'refused', NOT_IN_PREVIEW)
  const asked = pathOfRequest(url.pathname)
  if (asked === undefined) return page(404, 'missing', 'There is no such file in this preview.')
  try {
    if (!await content.kept(signal)) return page(410, 'missing', 'The files of this preview are no longer kept on this computer, so there is nothing more to show. Close this tab.')
    const answer = await content.read(asked.path, signal)
    if (answer.ok) {
      const type = answer.contentType ?? contentTypeFor(answer.servedPath ?? url.pathname)
      return { status: 200, outcome: 'served', headers: { ...BASE_HEADERS, 'content-type': type }, body: request.method === 'HEAD' ? '' : answer.bytes }
    }
    return page(...failurePage(answer.failure))
  } catch {
    return page(500, 'missing', 'This file could not be read from this computer.')
  }
}

function failurePage (failure: CodeFailure): [number, PreviewReply['outcome'], string] {
  switch (failure) {
    case 'not-found': return [404, 'missing', 'There is no such file in this preview.']
    case 'limit': return [413, 'missing', 'This file is too large to show in a preview.']
    case 'unverifiable': return [502, 'missing', 'This file does not match its content id, so it is not shown.']
    default: return [404, 'missing', 'This file could not be read from this computer.']
  }
}
