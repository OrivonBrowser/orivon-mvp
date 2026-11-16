// The rules of inspecting a folder, over a surface that runs it: only a folder the asking site keeps is run, a site and the computer run a
// few at a time, and whatever the outcome the view is ended and its session emptied before its slot is handed out again. Nothing here
// knows Electron: the view is the surface's (`preview-surface.ts`), so every refusal and every ending is a unit test. An inspection reads
// what the site stored itself, in the same sealed session a preview has, and gives back only what that page showed and reported.

import { InspectionCollector, shapeInspection } from './preview-inspect-collect.js'
import { inspectionBudgetMs } from './preview-inspect-rules.js'
import type { InspectAsk, InspectOutcome, InspectionReading, PreviewAsk, PreviewHooks, PreviewInspector, PreviewOutcome, PreviewSurface } from './preview-ports.js'
import type { PreviewBook, PreviewOwner } from './preview-rules.js'

export interface InspectorInputs {
  readonly book: PreviewBook
  /** Whether the asking site keeps the folder, the way a preview asks it: the same refusal, in the same words of the report. */
  readonly keeps: (ask: PreviewAsk) => Promise<PreviewOutcome>
  readonly hooksFor: (slot: number) => PreviewHooks
  readonly surface: PreviewSurface
  readonly now: () => number
}

export function createInspector (inputs: InspectorInputs): PreviewInspector {
  return async function inspect (ask: InspectAsk): Promise<InspectOutcome> {
    const started = inputs.now()
    const kept = await inputs.keeps(ask)
    if (!kept.ok) return kept.why === 'failed' ? kept : { ok: false, why: kept.why === 'not-kept' ? 'not-kept' : 'unavailable' }
    const collector = new InspectionCollector(ask.cid)
    const owner: PreviewOwner = { caller: ask.caller, cid: ask.cid, origin: ask.origin, sender: ask.sender }
    const opening = inputs.book.inspect(owner, collector)
    if (!opening.ok) return { ok: false, why: 'limit' }
    const { slot } = opening.preview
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
}
