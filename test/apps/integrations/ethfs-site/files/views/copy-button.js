// A button that puts a text on the clipboard, and says so. A browser may refuse the clipboard to a page; then the text is
// selected in a field instead, which a person copies by hand.

import { el } from '../dom.js'

/** @param {string} text @param {string} label */
export function copyButton (text, label) {
  const button = el('button', { class: 'btn', type: 'button', text: label })
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text)
      button.textContent = 'Copied'
    } catch {
      const field = el('input', { class: 'mono copy-field', readonly: true, value: text, 'aria-label': 'The text to copy' })
      button.replaceWith(field)
      ;/** @type {HTMLInputElement} */ (field).select()
      return
    }
    setTimeout(() => { button.textContent = label }, 1500)
  })
  return button
}
