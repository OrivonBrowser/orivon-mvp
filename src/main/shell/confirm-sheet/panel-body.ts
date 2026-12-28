// The panel a confirmation body asks to have laid over the sheet, and the body the sheet draws when that panel is not there. Pure, no Electron.
import type { ConfirmBody } from './confirm-spec.js'
import type { SeriesPanel } from './series-body.js'

/** The Account's page a body names: an integration body's own, or the one a series names beside its steps. Undefined for every other body. */
export function panelOf (body: ConfirmBody): SeriesPanel | undefined {
  if (body.kind === 'integration') return { origin: body.origin, path: body.path }
  return body.kind === 'series' ? body.panel : undefined
}

/** What the sheet draws when the panel is not there: the shell's own Details for an integration body, and the series with its steps alone. */
export function withoutPanel (body: ConfirmBody): ConfirmBody {
  if (body.kind === 'integration') return { kind: 'shell' }
  if (body.kind !== 'series' || body.panel === undefined) return body
  const { panel: _gone, ...steps } = body
  return steps
}
