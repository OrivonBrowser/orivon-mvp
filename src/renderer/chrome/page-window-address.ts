// The address in a page window's bar: the host alone, with a port only when it is not the usual one, and never cut at
// its end. When it does not fit, its start is left out, so a long name before a site's own cannot pass for that site.

const ELLIPSIS = '…'
const AUTHORITY = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)/

/** What the bar writes for `displayUrl`. A blob: page is named by the origin that made it, and an address with no host
 * by its scheme alone: its text is the page's to choose, and cut from the start it could end in any name. */
export function pageWindowAddress (displayUrl: string): string {
  if (displayUrl === 'about:blank') return displayUrl
  const url = displayUrl.startsWith('blob:') ? displayUrl.slice('blob:'.length) : displayUrl
  const match = AUTHORITY.exec(url)
  const authority = match?.[2] ?? ''
  const host = authority.slice(authority.lastIndexOf('@') + 1)
  if (match === null || host === '') return `${displayUrl.slice(0, displayUrl.indexOf(':') + 1)}`
  const scheme = (match[1] ?? '').toLowerCase()
  return scheme === 'http' || scheme === 'https' ? host : `${scheme}://${host}`
}

/** `text`, or the longest of its ends that `fits` once marked as cut. */
export function fitStart (text: string, fits: (shown: string) => boolean): string {
  if (fits(text)) return text
  let low = 0
  let high = text.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (fits(`${ELLIPSIS}${text.slice(text.length - middle)}`)) low = middle
    else high = middle - 1
  }
  return `${ELLIPSIS}${text.slice(text.length - low)}`
}

/** Writes `address` into `box`, cut to it. The Web3 mark is kept only while all of the address still shows beside it. */
export function drawPageWindowAddress (box: HTMLElement, address: string, mark: HTMLElement | null): void {
  const span = box.firstElementChild as HTMLElement
  const fits = (shown: string): boolean => {
    span.textContent = shown
    return span.getBoundingClientRect().width <= box.clientWidth
  }
  if (mark !== null) mark.dataset['noRoom'] = 'false'
  if (mark !== null && !fits(address)) mark.dataset['noRoom'] = 'true'
  span.textContent = fitStart(address, fits)
}
