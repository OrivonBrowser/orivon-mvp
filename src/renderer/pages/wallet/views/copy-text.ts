// Puts an address on the clipboard from the page. An address is public, so the page does it itself; a phrase never goes this way
// (main copies it, `reveal.ts`).
import { h } from '../../shared/dom.js'

/** Whether the text reached the clipboard: the asynchronous clipboard first, then the copy command on a selected text. */
export async function copyText (text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // The page may not hold the focus the asynchronous clipboard wants; the copy command asks only for the press that started it.
  }
  const area = h('textarea', { value: text, readOnly: true })
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.append(area)
  try {
    area.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
  }
}
