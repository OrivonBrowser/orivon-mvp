import type { SiteTrust } from '../../main/browsing/site-trust.js'
import { sourceRatingLine } from '../../trust/website-level.js'
import { paintShield, web3Shield } from '../web3-shield.js'

// The Served by block of the site-info popover, for a page an integration served for a scheme it claims: the integration by the name the person reads it
// under, with the mark of its own rating, the address and what the mount reads, and what the Web3 Score providers say of the integration. It is
// evidence beside the level and never part of it: the words are the verifier's (`protocol-evidence.ts`) and the trust code's (`sourceRatingLine`).

function line (className: string, text: string): HTMLElement {
  const p = document.createElement('p')
  p.className = className
  p.textContent = text
  return p
}

/** The block, or undefined for a page no integration served for a claimed scheme. */
export function renderServedBy (trust: SiteTrust | null): HTMLElement | undefined {
  const loaded = trust?.name?.loadedFrom
  if (trust === null || loaded?.protocol === undefined) return undefined
  const block = document.createElement('div')
  block.className = `loaded-from served-by ${loaded.tone}`
  block.id = 'served-by'
  const text = document.createElement('p')
  text.className = 'loaded-text'
  const label = document.createElement('span')
  label.className = 'loaded-label'
  label.textContent = 'Served by'
  const source = document.createElement('span')
  source.className = 'loaded-source'
  source.textContent = loaded.name
  const cap = trust.sourceCap
  // The integration's own rating, not the page's: nothing is drawn as a level for one nobody has rated, or while the first provider is still asked.
  const mark = web3Shield()
  paintShield(mark, cap?.rated === true ? cap.level : null)
  mark.classList.add('served-mark')
  text.append(label, ' ', source, ' ', mark)
  block.append(text)
  if (cap !== undefined) block.append(line('served-rating', sourceRatingLine(cap)))
  block.append(line('loaded-record', loaded.record))
  return block
}
