import type { SiteTrust } from '../../main/browsing/site-trust.js'
import { chevronDownIcon, warningIcon } from './icons.js'
import { choiceNote, failedLines, LOAD_FROM_TITLE, USE_MY_ORDER } from './loading-model.js'
import { renderServedBy } from './served-by.js'

// The Loaded from block of the site-info main page, for a page the verifier served: which source loaded it and what stands behind
// its bytes, the record, the sources that failed first, what comparing its files with a second source found, and the way to the Load from page. The words are `loading-model.ts`'s and
// the verifier's (`LoadedFrom`); nothing here comes from anything a site wrote except through them.

export interface LoadedFromCallbacks {
  readonly onOpenLoadFrom: () => void
  readonly onUseMyOrder: () => void
}

function line (className: string, text: string): HTMLElement {
  const p = document.createElement('p')
  p.className = className
  p.textContent = text
  return p
}

function linkButton (id: string, text: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.id = id
  button.className = 'link-button'
  button.textContent = text
  button.addEventListener('click', onClick)
  return button
}

/** The block, or undefined for a page no verifier source served. The Load from button is there only when the page has rows to choose between. */
export function renderLoadedFrom (trust: SiteTrust | null, callbacks: LoadedFromCallbacks): HTMLElement | undefined {
  const loaded = trust?.name?.loadedFrom
  if (trust === null || loaded === undefined) return undefined
  if (loaded.protocol !== undefined) return renderServedBy(trust)
  const block = document.createElement('div')
  block.className = `loaded-from ${loaded.tone}`
  block.id = 'loaded-from'

  const head = document.createElement('div')
  head.className = 'loaded-head'
  const text = document.createElement('p')
  text.className = 'loaded-text'
  const label = document.createElement('span')
  label.className = 'loaded-label'
  label.textContent = 'Loaded from'
  const source = document.createElement('span')
  source.className = 'loaded-source'
  source.textContent = loaded.text
  text.append(label, ' ', source)
  head.append(text)
  if (trust.loading !== undefined) {
    const open = document.createElement('button')
    open.type = 'button'
    open.id = 'load-from-open'
    open.className = 'link-button load-from-open'
    open.append(LOAD_FROM_TITLE, chevronDownIcon())
    open.addEventListener('click', callbacks.onOpenLoadFrom)
    head.append(open)
  }
  block.append(head, line('loaded-record', loaded.record))

  const { lines, more } = failedLines(loaded)
  for (const failed of lines) {
    const row = document.createElement('p')
    row.className = `loaded-failed ${failed.fault ? 'danger' : 'warn'}`
    const message = document.createElement('span')
    message.textContent = failed.text
    row.append(warningIcon(), message)
    block.append(row)
  }
  if (more > 0) block.append(line('loaded-record', `and ${String(more)} more tried before it`))

  if (loaded.crossCheck !== undefined) {
    const row = document.createElement('p')
    row.className = `loaded-cross ${loaded.crossCheck.tone}`
    const message = document.createElement('span')
    message.textContent = loaded.crossCheck.text
    if (loaded.crossCheck.tone === 'danger') row.append(warningIcon())
    row.append(message)
    block.append(row)
  }

  const chosen = trust.loading === undefined ? undefined : choiceNote(loaded, trust.loading.choice, trust.loading.installed)
  if (chosen !== undefined) {
    const row = document.createElement('p')
    row.className = 'loaded-choice'
    const message = document.createElement('span')
    message.textContent = chosen
    row.append(message, linkButton('load-from-reset', USE_MY_ORDER, callbacks.onUseMyOrder))
    block.append(row)
  }
  return block
}
