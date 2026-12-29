// What a key typed in an Account's panel means to the browser, before the panel's page sees it. Tab is never left to the browser's own
// focus traversal, which would hand the keyboard on to the sheet's buttons: the panel moves focus among its own controls instead.
// Escape is the way out, back to the sheet's frame. No Electron import.

/** The part of a key event used here. */
export interface PanelInput {
  readonly type: string
  readonly key: string
  readonly shift?: boolean
  readonly control?: boolean
  readonly alt?: boolean
  readonly meta?: boolean
}

export type PanelKey = { readonly kind: 'tab', readonly reverse: boolean } | { readonly kind: 'leave' } | { readonly kind: 'pass' }

export function panelKeyRule (input: PanelInput): PanelKey {
  if (input.type !== 'keyDown') return { kind: 'pass' }
  if (input.key === 'Tab') return { kind: 'tab', reverse: input.shift === true }
  if (input.control === true || input.alt === true || input.meta === true) return { kind: 'pass' }
  if (input.key === 'Escape') return { kind: 'leave' }
  return { kind: 'pass' }
}
