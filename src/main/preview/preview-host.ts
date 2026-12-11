// The rules of opening a preview, over a surface that shows it: only a folder the asking site keeps is opened, one site and the whole
// computer hold a few previews at most, a preview that is already open is brought forward instead of opened twice, and each file a
// preview asks for is read from the asking site's own space, after the content is found to be still kept there. Nothing here knows
// Electron: the windows and the sessions are the surface's (`preview-surface.ts`), so every refusal is a unit test.

import { canonicalContentId } from '../../standards/content-id.js'
import { MAX_CODE_READ_BYTES, type HostReplies } from '../../protocols/verifier-host/protocol.js'
import { createInspector } from './preview-inspect-host.js'
import { inspectionHeaders } from './preview-inspect-rules.js'
import { createKeptCheck } from './preview-kept.js'
import type { FolderInspector, PreviewAsk, PreviewHooks, PreviewInspector, PreviewOutcome, PreviewOpener, PreviewSurface } from './preview-ports.js'
import { PreviewBook, requestStaysInside, type OpenPreview, type PreviewOwner } from './preview-rules.js'
import { servePreview, type ServedContent } from './preview-serve.js'

/** Time a list of the pins is given. */
const PINS_MS = 10_000
/** Time one file of a preview is given. */
const READ_MS = 30_000
/** How long an answer to "is it still kept" is held. */
const HOLD_MS = 3_000

export interface PreviewHostInputs {
  readonly pins: (caller: string, deadlineMs: number, origin: string | undefined, signal: AbortSignal | undefined, sender: number | undefined) => Promise<HostReplies['ipfs-pins']>
  readonly get: (caller: string, cid: string, path: string | undefined, maxBytes: number, deadlineMs: number, origin: string | undefined, signal: AbortSignal | undefined, sender: number | undefined) => Promise<HostReplies['ipfs-get']>
  readonly surface: PreviewSurface
  readonly log?: (line: string) => void
  readonly now?: () => number
}

const refusal = (): Response => new Response('Orivon: this preview is closed', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } })

export function createPreviewHost (inputs: PreviewHostInputs): { readonly open: PreviewOpener, readonly inspect: PreviewInspector, readonly inspectFolder: FolderInspector, readonly book: PreviewBook } {
  const now = inputs.now ?? Date.now
  const book = new PreviewBook({ log: inputs.log ?? ((line) => { console.log(line) }), now })
  const hooksBySlot = new Map<number, PreviewHooks>()
  const contents = new WeakMap<OpenPreview, ServedContent>()

  function contentOf (preview: OpenPreview): ServedContent {
    let made = contents.get(preview)
    if (made === undefined) {
      made = {
        cid: preview.cid,
        read: async (path, signal) => await inputs.get(preview.caller, preview.cid, path, MAX_CODE_READ_BYTES, READ_MS, preview.origin, signal, preview.sender),
        kept: createKeptCheck({
          cid: preview.cid,
          now,
          holdMs: HOLD_MS,
          list: async () => {
            const reply = await inputs.pins(preview.caller, PINS_MS, preview.origin, undefined, preview.sender)
            return reply.ok ? reply.pins.map((pin) => pin.cid) : undefined
          }
        })
      }
      contents.set(preview, made)
    }
    return made
  }

  /** What the session of `slot` calls: always about the preview that holds the slot now, so a slot used again needs no new session. */
  function hooksFor (slot: number): PreviewHooks {
    let hooks = hooksBySlot.get(slot)
    if (hooks === undefined) {
      hooks = {
        allows: (url) => {
          const held = book.occupant(slot)
          return held !== undefined && requestStaysInside(url, held.cid)
        },
        blocked: (url) => {
          book.noteBlocked(slot)
          if (url !== undefined) book.occupant(slot)?.watcher?.blockedRequest(url)
        },
        answer: async (request) => {
          const held = book.occupant(slot)
          if (held === undefined) return refusal()
          const reply = await servePreview({ url: request.url, method: request.method }, contentOf(held), request.signal)
          if (reply.outcome === 'served') book.noteServed(slot)
          else if (reply.outcome === 'refused') book.noteBlocked(slot)
          held.watcher?.answered(request.url, reply.status)
          // An inspection's page is sandboxed as well: no modal dialog, popup or download, of a view nobody sees (`INSPECT_SANDBOX`).
          return new Response(reply.body as BodyInit, { status: reply.status, headers: held.watcher === undefined ? reply.headers : inspectionHeaders(reply.headers) })
        }
      }
      hooksBySlot.set(slot, hooks)
    }
    return hooks
  }

  async function keeps (ask: PreviewAsk): Promise<PreviewOutcome> {
    const wanted = ask.cid
    const listed = await inputs.pins(ask.caller, Math.min(ask.ms, PINS_MS), ask.origin, ask.signal, ask.sender)
    if (!listed.ok) {
      book.refused(`the files the site keeps could not be listed (${listed.failure})`)
      return { ok: false, why: 'failed', failure: listed.failure }
    }
    if (!listed.pins.some((pin) => (canonicalContentId(pin.cid) ?? pin.cid) === wanted)) {
      book.refused('the folder is not one the site keeps')
      return { ok: false, why: 'not-kept' }
    }
    return { ok: true }
  }

  async function open (ask: PreviewAsk): Promise<PreviewOutcome> {
    const already = book.existing(ask.caller, ask.cid)
    if (already !== undefined) {
      inputs.surface.reveal(already.slot)
      return { ok: true }
    }
    const kept = await keeps(ask)
    if (!kept.ok) return kept
    // The list took time: the same site may have opened the same folder meanwhile.
    const raced = book.existing(ask.caller, ask.cid)
    if (raced !== undefined) {
      inputs.surface.reveal(raced.slot)
      return { ok: true }
    }
    // Only who asked and what for is kept: the call's own deadline and signal end with the call.
    const owner: PreviewOwner = { caller: ask.caller, cid: ask.cid, origin: ask.origin, sender: ask.sender }
    const opening = book.open(owner)
    if (!opening.ok) return { ok: false, why: 'limit' }
    const { slot } = opening.preview
    let shown: Awaited<ReturnType<PreviewSurface['show']>>
    try {
      shown = await inputs.surface.show(slot, owner, hooksFor(slot))
    } catch {
      // A session that could not be set up may hold anything: the slot is not used again.
      book.release(slot, false)
      book.refused('the preview could not be set up')
      return { ok: false, why: 'no-window' }
    }
    if (typeof shown === 'string') {
      book.withdraw(slot)
      book.refused(shown === 'no-room' ? 'the window holds as many tabs as it may' : 'no window is open')
      return { ok: false, why: shown === 'no-room' ? 'limit' : 'no-window' }
    }
    shown.closed.then((wiped) => { book.release(slot, wiped) }).catch((error: unknown) => { console.error('[ipfs-preview] a close could not be recorded:', error) })
    return { ok: true }
  }

  const { inspect, inspectFolder } = createInspector({ book, keeps, hooksFor, serveFrom: (preview, content) => { contents.set(preview, content) }, surface: inputs.surface, now })
  return { open, inspect, inspectFolder, book }
}
