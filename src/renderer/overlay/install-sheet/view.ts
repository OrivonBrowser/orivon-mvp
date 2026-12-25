// What the install sheet accepts from main, checked once more here: a page that throws leaves an error state, so a malformed view never half-draws.
import type { SheetRow, SheetView } from '../../../main/page-install/sheet-view.js'
import { isGrantIconKind } from '../../pages/shared/grant-icons.js'
import { TYPE_ICONS } from '../../pages/shared/type-icons.js'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const RISKS = new Set(['low', 'medium', 'high', 'severe'])

function isRow (value: unknown): value is SheetRow {
  if (!isRecord(value)) return false
  if (value['kind'] === 'type') return typeof value['type'] === 'string' && Object.hasOwn(TYPE_ICONS, value['type']) && Array.isArray(value['names']) && value['names'].every((name) => typeof name === 'string')
  if (value['kind'] === 'change') return typeof value['words'] === 'string'
  return value['kind'] === 'grant' && typeof value['icon'] === 'string' && isGrantIconKind(value['icon']) && typeof value['words'] === 'string' &&
    (value['detail'] === undefined || typeof value['detail'] === 'string') && typeof value['risk'] === 'string' && RISKS.has(value['risk'])
}

const optionalText = (value: unknown): boolean => value === undefined || typeof value === 'string'

export function isSheetView (value: unknown): value is SheetView {
  if (!isRecord(value)) return false
  const text = ['title', 'name', 'byline', 'packageLine', 'heading', 'askedBy', 'hashLine'].every((key) => typeof value[key] === 'string')
  return text && (value['mode'] === 'add' || value['mode'] === 'update') && (value['button'] === 'Add' || value['button'] === 'Update') &&
    optionalText(value['picture']) && optionalText(value['change']) && optionalText(value['note']) && optionalText(value['twice']) &&
    Array.isArray(value['facts']) && value['facts'].every((fact) => typeof fact === 'string') &&
    Array.isArray(value['losses']) && value['losses'].every((line) => typeof line === 'string') &&
    typeof value['verified'] === 'boolean' && typeof value['nothingNew'] === 'boolean' && typeof value['risky'] === 'boolean' && typeof value['guardMs'] === 'number' &&
    (value['badge'] === undefined || isRecord(value['badge'])) && Array.isArray(value['rows']) && value['rows'].every(isRow)
}
