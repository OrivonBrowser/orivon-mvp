// The rules of inspecting a folder, over a surface that runs it: a folder the asking site keeps, or one it hands in as a CAR, is run, a site and
// the computer run a few at a time, and whatever the outcome the view is ended and its session emptied before its slot is handed out again.
// Nothing here knows Electron: the view is the surface's (`preview-surface.ts`), so every refusal and every ending is a unit test. An inspection
// reads what the site stored itself, or the blocks it handed in, in the same sealed session a preview has, and gives back only what that page
// showed and reported. A folder handed in is read and checked in memory (`../../protocols/ipfs/car-blocks.ts`), is never kept, and is dropped
// when the inspection ends.

import { readCarFolder } from '../../protocols/ipfs/car-blocks.js'
import { InspectionCollector, shapeInspection } from './preview-inspect-collect.js'
import { INSPECT_LIMITS, inspectionBudgetMs } from './preview-inspect-rules.js'
import { folderContent } from './preview-folder.js'
import type { FolderInspector, InspectAsk, InspectFolderAsk, InspectOutcome, InspectionReading, PreviewAsk, PreviewHooks, PreviewInspector, PreviewOutcome, PreviewSurface } from './preview-ports.js'
import { MAX_HOST_LABEL } from './preview-rules.js'
import type { OpenPreview, PreviewBook, PreviewOwner } from './preview-rules.js'
import type { ServedContent } from './preview-serve.js'

export interface InspectorInputs {
  readonly book: PreviewBook
  /** Whether the asking site keeps the folder, the way a preview asks it: the same refusal, in the same words of the report. */
  readonly keeps: (ask: PreviewAsk) => Promise<PreviewOutcome>
  readonly hooksFor: (slot: number) => PreviewHooks
  /** Makes `content` what the session of `preview` is answered from, in place of the files the site keeps. */
  readonly serveFrom: (preview: OpenPreview, content: ServedContent) => void
  readonly surface: PreviewSurface
  readonly now: () => number
}

type Ran = Extract<InspectOutcome, { readonly ok: true }> | { readonly ok: false, readonly why: 'limit' | 'unavailable' }

export function createInspector (inputs: InspectorInputs): { readonly inspect: PreviewInspector, readonly inspectFolder: FolderInspector } {
  /** Runs the folder `ask.cid` names in a slot of its own and reads it, with `content` serving its files when the folder was handed in. */
  async function run (ask: InspectAsk, started: number, content?: ServedContent): Promise<Ran> {
    const collector = new InspectionCollector(ask.cid)
    const owner: PreviewOwner = { caller: ask.caller, cid: ask.cid, origin: ask.origin, sender: ask.sender }
    const opening = inputs.book.inspect(owner, collector)
    if (!opening.ok) return { ok: false, why: 'limit' }
    const { slot } = opening.preview
    if (content !== undefined) inputs.serveFrom(opening.preview, content)
    let reading: InspectionReading
    try {
      reading = await inputs.surface.inspect(slot, owner, inputs.hooksFor(slot), ask.plan, inspectionBudgetMs(ask.ms - (inputs.now() - started)), ask.signal, collector)
    } catch {
      // A session that could not be set up may hold anything: the slot is not used again.
      inputs.book.finish(slot, false, 'could not be set up')
      return { ok: false, why: 'unavailable' }
    }
    const result = shapeInspection(collector.collected(), reading.page, reading.picture)
    inputs.book.finish(slot, reading.wiped, `${result.status}, ${String(result.screenshot?.byteLength ?? 0)} bytes of picture`)
    return { ok: true, result }
  }

  async function inspect (ask: InspectAsk): Promise<InspectOutcome> {
    const started = inputs.now()
    const kept = await inputs.keeps(ask)
    if (!kept.ok) return kept.why === 'failed' ? kept : { ok: false, why: kept.why === 'not-kept' ? 'not-kept' : 'unavailable' }
    return await run(ask, started)
  }

  async function inspectFolder (ask: InspectFolderAsk): Promise<Awaited<ReturnType<FolderInspector>>> {
    const started = inputs.now()
    // The checks below cost time and memory, so they wait until an inspection could start.
    if (!inputs.book.canInspect(ask.caller)) return { ok: false, why: 'limit' }
    const read = await readCarFolder(ask.car, { maxBlocks: INSPECT_LIMITS.carBlocks, maxBlockBytes: INSPECT_LIMITS.carBytes })
    if (!read.ok) {
      inputs.book.refused(`the folder handed in is not one this browser will run: ${read.reason}`)
      return { ok: false, why: 'invalid' }
    }
    const { folder } = read
    try {
      if (folder.cid.length > MAX_HOST_LABEL) {
        inputs.book.refused('the folder handed in has a root whose content id is too long to be an address')
        return { ok: false, why: 'invalid' }
      }
      inputs.book.handedIn(ask.car.length, folder.blocks.size)
      return await run({ cid: folder.cid, caller: ask.caller, origin: ask.origin, sender: ask.sender, ms: ask.ms, signal: ask.signal, plan: ask.plan }, started, folderContent(folder))
    } finally {
      folder.drop()
    }
  }

  return { inspect, inspectFolder }
}
