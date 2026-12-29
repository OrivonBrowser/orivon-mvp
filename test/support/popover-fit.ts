// How well a toolbar popover's window fits its page, read from the popover's own page: the one measure the wallet popover's specs share.
import type { Page } from 'playwright'

/** The pixels between the end of the popover's content, its last block and the page's bottom padding, and the window's bottom edge: 0 for a popover as tall as its content, positive for one taller, negative for one too short. NaN when the page has no `#page`. */
export async function spareBelowContent (popover: Page): Promise<number> {
  return await popover.evaluate(() => {
    const page = document.querySelector<HTMLElement>('#page')
    if (page === null) return Number.NaN
    let bottom = 0
    for (const child of page.children) bottom = Math.max(bottom, child.getBoundingClientRect().bottom + page.scrollTop)
    return window.innerHeight - (bottom + parseFloat(getComputedStyle(page).paddingBottom))
  })
}
