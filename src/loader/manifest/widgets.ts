// `Manifest.widgets` (contracts/integrations.ts carries the meaning): small views a site offers a dashboard
// to place. An entry whose `id` or `name` is past its bound is skipped and listed; more entries than
// `INTEGRATION_LIMITS.widgets` makes the loader ignore the whole field and say so.

import { INTEGRATION_LIMITS } from '../../contracts/index.js'
import type { IntegrationWidget } from '../../contracts/index.js'
import { bundlePath, checkId, compact, present, requiredText, skip, skipReason } from './integration-values.js'
import type { Fields } from './integration-values.js'
import { describeValue, extraKey, isRecord, reject } from './manifest.js'

/** The parity guard (scripts/guards/manifest-parity.mjs) reads this list against `IntegrationWidget`. */
const WIDGET_KEYS = ['id', 'name', 'entry', 'minWidth', 'minHeight']

/** AI-chosen: no widget needs a minimum wider than a large screen. */
const MAX_MINIMUM = 4096

export interface WidgetsRead {
  readonly widgets: readonly IntegrationWidget[] | undefined
  readonly ignored: readonly string[]
}

function minimum (raw: Fields, path: string, key: string): number | undefined {
  const value = present(raw, key)
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_MINIMUM) reject(`${path}.${key} must be an integer from 1 to ${String(MAX_MINIMUM)}, got ${describeValue(value)}`)
  return value
}

/** The widget, or the note saying why it is skipped. */
function readWidget (raw: unknown, path: string): IntegrationWidget | string {
  try {
    return readWidgetFields(raw, path)
  } catch (error) {
    return `${skipReason(error)}: skipped`
  }
}

function readWidgetFields (raw: unknown, path: string): IntegrationWidget | string {
  if (!isRecord(raw)) return reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, WIDGET_KEYS)
  if (extra !== null) skip(`${path} has an unrecognised field: ${describeValue(extra)}`)
  const id = present(raw, 'id')
  const name = present(raw, 'name')
  if (typeof id === 'string' && id.length > INTEGRATION_LIMITS.idLength) return `${path}: id is ${String(id.length)} characters, past the ${String(INTEGRATION_LIMITS.idLength)} allowed: skipped`
  if (typeof name === 'string' && name.length > INTEGRATION_LIMITS.nameLength) return `${path}: name is ${String(name.length)} characters, past the ${String(INTEGRATION_LIMITS.nameLength)} allowed: skipped`
  const checkedId = requiredText(raw, path, 'id')
  checkId(checkedId, `${path}.id`)
  return compact({
    id: checkedId,
    name: requiredText(raw, path, 'name', INTEGRATION_LIMITS.nameLength),
    entry: bundlePath(raw, path, 'entry', true),
    minWidth: minimum(raw, path, 'minWidth'),
    minHeight: minimum(raw, path, 'minHeight')
  }) as unknown as IntegrationWidget
}

export function readWidgets (manifest: Fields): WidgetsRead {
  const raw = present(manifest, 'widgets')
  if (raw === undefined) return { widgets: undefined, ignored: [] }
  if (!Array.isArray(raw)) reject(`widgets must be an array, got ${describeValue(raw)}`)
  if (raw.length === 0) reject('widgets must not be empty when present -- omit the field instead')
  if (raw.length > INTEGRATION_LIMITS.widgets) {
    return { widgets: undefined, ignored: [`widgets has ${String(raw.length)} entries, more than the ${String(INTEGRATION_LIMITS.widgets)} allowed: the whole field is ignored`] }
  }
  const widgets: IntegrationWidget[] = []
  const ignored: string[] = []
  raw.forEach((entry: unknown, index) => {
    const path = `widgets[${String(index)}]`
    const read = readWidget(entry, path)
    if (typeof read === 'string') { ignored.push(read); return }
    if (widgets.some((widget) => widget.id === read.id)) reject(`${path}.id repeats an earlier widget: ${describeValue(read.id)}`)
    widgets.push(read)
  })
  return { widgets: widgets.length === 0 ? undefined : widgets, ignored }
}
