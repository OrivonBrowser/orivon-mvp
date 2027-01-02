// The three small things that open over the page: the menu of an app, a folder, and the line that says what just happened with its Undo.
import type { FeaturedApp } from '../featured-model.js'
import { appIcon, appTile, element } from './tiles.js'

export interface MenuChoice {
  readonly id: string
  readonly label: string
  readonly run: () => void
}

/** Keeps a box of `size` inside `most`, `margin` from both ends. */
const within = (at: number, size: number, most: number, margin = 10): number => Math.max(margin, Math.min(most - size - margin, at))

export interface Menu {
  /** Opens at a point of the page. `about` heads it: an app, or a folder's name. */
  open: (choices: readonly MenuChoice[], about: FeaturedApp | string | null, x: number, y: number) => void
  /** Closes it, and gives the keyboard back to what opened it. Answers whether it was open. */
  close: () => boolean
}

export function startMenu (box: HTMLElement, page: HTMLElement): Menu {
  let opener: HTMLElement | null = null
  const items = (): HTMLButtonElement[] => [...box.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]

  const close = (): boolean => {
    if (box.hidden) return false
    box.hidden = true
    if (opener?.isConnected === true) opener.focus({ preventScroll: true })
    opener = null
    return true
  }

  box.addEventListener('keydown', (event) => {
    const list = items()
    const at = list.indexOf(document.activeElement as HTMLButtonElement)
    const to = event.key === 'ArrowDown' ? at + 1 : event.key === 'ArrowUp' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? -1 : null
    if (to === null) return
    event.preventDefault()
    event.stopPropagation()
    list.at(to % list.length)?.focus()
  })

  return {
    close,
    open: (choices, about, x, y) => {
      opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
      const head = about === null
        ? []
        : typeof about === 'string'
          ? [element('p', 'app-menu-head', element('span', 'app-words', element('span', 'app-name', about)))]
          : [element('p', 'app-menu-head', appIcon(about), element('span', 'app-words', element('span', 'app-name', about.name), element('span', 'app-summary', about.summary)))]
      box.replaceChildren(...head, ...choices.map((choice) => {
        const button = element('button', 'app-menu-item', choice.label)
        button.type = 'button'
        button.setAttribute('role', 'menuitem')
        button.dataset['choice'] = choice.id
        button.addEventListener('click', () => { close(); choice.run() })
        return button
      }))
      box.hidden = false
      const from = page.getBoundingClientRect()
      const top = y - from.top
      box.style.left = `${String(within(x - from.left, box.offsetWidth, from.width))}px`
      box.style.top = `${String(within(top + box.offsetHeight > from.height - 10 ? top - box.offsetHeight : top, box.offsetHeight, from.height))}px`
      items()[0]?.focus({ preventScroll: true })
    }
  }
}

export interface FolderView {
  open: (key: string, name: string, apps: readonly FeaturedApp[], from: HTMLElement) => void
  close: () => boolean
  /** The key of the folder that is open. */
  key: () => string | null
  /** Puts the keyboard on the name, to change it. */
  editName: () => void
  holds: (x: number, y: number) => boolean
}

/** How far outside an open folder a held app must be to have left it. */
const LEFT_BEHIND = 8

export function startFolder (box: HTMLElement, page: HTMLElement, rename: (key: string, name: string) => void): FolderView {
  let shown: string | null = null
  const name = element('input', 'folder-name')
  name.type = 'text'
  name.maxLength = 40
  name.spellcheck = false
  name.setAttribute('aria-label', 'Folder name')
  const inside = element('div', 'folder-apps')
  box.append(inside, name)

  const close = (): boolean => {
    if (shown === null) return false
    shown = null
    box.hidden = true
    return true
  }
  name.addEventListener('change', () => { if (shown !== null) rename(shown, name.value.trim() === '' ? 'Folder' : name.value.trim()) })
  name.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    name.blur()
    close()
  })

  return {
    close,
    key: () => shown,
    editName: () => { name.focus({ preventScroll: true }); name.select() },
    holds: (x, y) => {
      if (shown === null) return false
      const r = box.getBoundingClientRect()
      return x > r.left - LEFT_BEHIND && x < r.right + LEFT_BEHIND && y > r.top - LEFT_BEHIND && y < r.bottom + LEFT_BEHIND
    },
    open: (key, called, apps, from) => {
      shown = key
      name.value = called
      inside.style.setProperty('--folder-columns', String(apps.length > 9 ? 4 : Math.min(3, Math.max(2, apps.length))))
      inside.replaceChildren(...apps.map((app) => appTile(app)))
      box.hidden = false
      const [at, all] = [from.getBoundingClientRect(), page.getBoundingClientRect()]
      const below = at.top - all.top - 6
      const top = from.closest('.dock') !== null ? at.top - all.top - box.offsetHeight - 14 : below + box.offsetHeight > all.height - 12 ? at.bottom - all.top + 6 - box.offsetHeight : below
      box.style.left = `${String(within(at.left - all.left + at.width / 2 - box.offsetWidth / 2, box.offsetWidth, all.width))}px`
      box.style.top = `${String(within(top, box.offsetHeight, all.height))}px`
      inside.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
    }
  }
}

const SAID_MS = 2200
const UNDO_MS = 6000

/** Says what happened at the bottom of the page for a moment, with an Undo when `undo` is given. */
export function startSaying (box: HTMLElement): (words: string, undo?: () => void) => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  return (words, undo) => {
    clearTimeout(timer)
    box.replaceChildren(element('span', 'said-words', words))
    if (undo !== undefined) {
      const button = element('button', 'said-undo', 'Undo')
      button.type = 'button'
      button.addEventListener('click', () => { box.classList.remove('shown'); undo() })
      box.append(button)
    }
    box.classList.add('shown')
    timer = setTimeout(() => { box.classList.remove('shown') }, undo === undefined ? SAID_MS : UNDO_MS)
  }
}
