import { isRovingKey, rovingTarget } from '../chrome/roving.js'
import type { RovingKey } from '../chrome/roving.js'

// The keys of a radiogroup in the site-info popup. Arrow keys move between the radios and Space or Enter chooses, so a choice that
// applies at once is never made by passing over a radio.

/** Maps the vertical keys of a radiogroup onto the keys the row-of-controls helper moves by. */
function rovingKeyOf (key: string): RovingKey | undefined {
  const mapped = key === 'ArrowDown' ? 'ArrowRight' : key === 'ArrowUp' ? 'ArrowLeft' : key
  return isRovingKey(mapped) ? mapped : undefined
}

/** Moves the one Tab stop of `buttons` with the arrow keys, Home and End. */
export function wireRadioKeys (group: HTMLElement, buttons: readonly HTMLButtonElement[]): void {
  group.addEventListener('keydown', (event) => {
    const key = rovingKeyOf(event.key)
    const current = buttons.findIndex((button) => button === document.activeElement)
    if (key === undefined || current < 0) return
    event.preventDefault()
    const next = buttons[rovingTarget(buttons.map(() => true), current, key)]
    for (const button of buttons) button.tabIndex = button === next ? 0 : -1
    next?.focus()
  })
}
