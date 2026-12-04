// The flags of a sheet's facts, drawn in two places by whose words they are. A flag the browser wrote is a pill in the strip, with a stop icon when it is a danger.
// A flag an installed Crypto wrote (`quoted`) is never a pill: it is a quoted line inside the box that names that Crypto, in the face every quoted word wears.
import { h } from '../../pages/shared/dom.js'
import { stopIcon } from '../../pages/shared/icons.js'
import type { ConfirmChip } from '../../../main/shell/confirm-sheet/confirm-spec.js'

/** The flags the browser wrote, in the order given. */
export const browserChips = (chips: readonly ConfirmChip[]): ConfirmChip[] => chips.filter((chip) => chip.quoted !== true)

/** The flags an installed Crypto wrote, in the order given. */
export const quotedChips = (chips: readonly ConfirmChip[]): ConfirmChip[] => chips.filter((chip) => chip.quoted === true)

/** The pills of the flags the browser wrote, or nothing when there are none. */
export function chipPills (chips: readonly ConfirmChip[]): HTMLElement | null {
  const own = browserChips(chips)
  return own.length === 0 ? null : h('ul', { className: 'cs-chips' }, ...own.map((chip) => h('li', { className: `cs-chip ${chip.kind}` }, chip.kind === 'danger' ? stopIcon() : null, chip.text)))
}

/** The lines of the flags an installed Crypto wrote, for the box of its words, or nothing when there are none. */
export function saidChips (chips: readonly ConfirmChip[]): HTMLElement | null {
  const said = quotedChips(chips)
  return said.length === 0 ? null : h('ul', { className: 'cs-rows cs-payload-rows cs-said-chips' }, ...said.map((chip) => h('li', { className: 'cs-quoted' }, chip.text)))
}
