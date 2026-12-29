// The page's own element builder and the two pictures it draws itself. Text goes in as a text node, never as HTML.

type Child = Node | string | null | undefined | false

export function h<K extends keyof HTMLElementTagNameMap> (tag: K, props: Partial<HTMLElementTagNameMap[K]> | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  if (props !== null) Object.assign(element, props)
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    element.append(typeof child === 'string' ? document.createTextNode(child) : child)
  }
  return element
}

export function chevron (): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  line.setAttribute('d', 'M6 9l6 6 6-6')
  svg.append(line)
  return svg
}

/** The mark of a service, or the first letter of the name where there is none or it fails to load. It is decoration: the name beside it is what is read out. */
export function serviceTile (src: string | undefined, name: string): HTMLElement {
  const letter = (): HTMLElement => {
    const tile = h('div', { className: 'row-tile letter', textContent: name.trim().charAt(0).toUpperCase() })
    tile.setAttribute('aria-hidden', 'true')
    return tile
  }
  if (src === undefined) return letter()
  const img = h('img', { className: 'row-tile', src, alt: '', draggable: false })
  img.setAttribute('aria-hidden', 'true')
  img.addEventListener('error', () => { img.replaceWith(letter()) }, { once: true })
  return img
}

/** Runs `draw`, then focuses the control under `root` whose `data-focus` matches the one that had the keyboard. */
export function redrawKeepingFocus (root: ParentNode, draw: () => void): void {
  const key = (document.activeElement as HTMLElement | null)?.dataset?.['focus']
  draw()
  if (key !== undefined) focusOn(root, key, false)
}

export function focusOn (root: ParentNode, key: string, scroll: boolean): void {
  root.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`)?.focus({ preventScroll: !scroll })
}
