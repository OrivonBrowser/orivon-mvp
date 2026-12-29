// Open a file by what names it: a pointer, an eth:// address or a filename. The form only decides where to go; the file page reads.

import { el, fill } from '../dom.js'
import { fileHash } from '../router.js'
import { parseTarget } from '../target.js'

/** @param {HTMLElement} root @param {{ navigate: (hash: string) => void }} app */
export function openView (root, app) {
  const input = /** @type {HTMLInputElement} */ (el('input', { id: 'open-target', class: 'wide mono', type: 'text', placeholder: 'eth://0x... or 0x... or a filename', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'open-help' }))
  const problem = el('p', { class: 'problem', role: 'alert' })
  const form = el('form', { class: 'open-form' },
    el('label', { for: 'open-target', text: 'Pointer, eth:// address or filename' }),
    el('div', { class: 'row' }, input, el('button', { class: 'btn primary', type: 'submit', text: 'Open' })),
    problem)
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const target = parseTarget(input.value)
    if (target.kind === 'invalid') {
      problem.textContent = target.reason
      return
    }
    problem.textContent = ''
    app.navigate(fileHash(target.kind === 'pointer' ? target.pointer : target.filename))
  })
  fill(root,
    el('header', { class: 'page-head' },
      el('h1', { text: 'Open a file' }),
      el('p', { class: 'lede', text: 'Read a file kept on Ethereum through EthFS. Every byte is checked against the address that names it.' })),
    el('div', { class: 'panel' }, form),
    el('div', { class: 'panel', id: 'open-help' },
      el('h2', { text: 'What names a file' }),
      el('dl', { class: 'terms' },
        el('dt', { text: 'A pointer, or an eth:// address' }),
        el('dd', { text: '0x and 40 hexadecimal digits, with eth:// before it for an address. It names the file itself: no one can write other content to it, and the file cannot change.' }),
        el('dt', { text: 'A filename' }),
        el('dd', { text: 'A name in EthFS\'s one shared list, kept by whoever wrote it first. It is how files are found, and what it points to is your Ethereum node\'s answer, so prefer the pointer when you can.' }))))
  input.focus()
}
