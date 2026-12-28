// The Web3 mark on a card of the Extensions type: what the Web3 Score providers say of the integration the card stands for, beside
// the extension's name, drawn as every other list of integrations draws it (`pages/shared/integration-mark-view.ts`). The mark
// belongs to the registry row of the extension, which the Integrations page holds and main names on the card (`parts.integration`).
import { h } from '../../../../shared/dom.js'
import { markChips } from '../../../../shared/integration-mark-view.js'
import type { ExtensionRow } from '../state.js'
import type { CardBadge } from '../types.js'

/** The row of the Integrations registry that stands for the card's extension, as main sent it; undefined when it named none. */
export function markRowIdOf (row: ExtensionRow): string | undefined {
  const sent = row.parts['integration']
  if (typeof sent !== 'object' || sent === null) return undefined
  const { rowId } = sent as { rowId?: unknown }
  return typeof rowId === 'string' && rowId !== '' ? rowId : undefined
}

/** The element that draws `mark` on a card; null when there is none to draw. */
export function markCell (mark: unknown): HTMLElement | null {
  const chips = markChips(mark)
  return chips.length === 0 ? null : h('span', { className: 'row-marks' }, ...chips)
}

export const markBadge: CardBadge = {
  render: (row, ctx) => {
    const id = markRowIdOf(row)
    return id === undefined ? null : markCell(ctx.markOf(id))
  }
}
