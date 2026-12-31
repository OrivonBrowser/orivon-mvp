// The cross that removes a row of a list and asks twice: the first press turns it into the confirming button for a few seconds.
import { armEnded } from '../../shared/armed.js'
import { h } from '../../shared/dom.js'
import { closeIcon } from '../../shared/icons.js'

const ARM_MS = 4000

export function removeButton (className: string, name: string, remove: () => Promise<unknown>): HTMLElement {
  const button = h('button', { className: `btn icon ${className}`, type: 'button', title: 'Remove', ariaLabel: `Remove ${name}` }, closeIcon())
  button.addEventListener('click', () => {
    const confirm = h('button', { className: 'btn danger armed small', type: 'button', textContent: 'Click again to remove', ariaLabel: `Click again to remove ${name}` })
    const timer = setTimeout(() => { confirm.replaceWith(button); armEnded() }, ARM_MS)
    confirm.addEventListener('click', () => {
      clearTimeout(timer)
      // No longer waiting for a second click: the page holds its redraws back while a button is armed.
      confirm.classList.remove('armed')
      confirm.disabled = true
      void remove().then(() => { armEnded() })
    })
    button.replaceWith(confirm)
    confirm.focus()
  })
  return button
}
