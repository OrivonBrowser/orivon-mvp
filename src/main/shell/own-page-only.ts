// Whether every frame of a tab's page is of the page's own site. A press of the person is one mark for the whole tab, so a page that embeds another
// site's frame cannot tell whose script a window opened after the press belongs to: that page asks the person instead of taking the press for the link.
import { originFromUrl } from '../../broker/policy/origin.js'

/** The part of a tab's contents this reads. */
export interface FramedPage {
  getURL: () => string
  readonly mainFrame: { readonly framesInSubtree: ReadonlyArray<{ readonly url: string }> }
}

/** True when the page has an origin and no frame of it, however deep, is of another one; a frame with no origin (a blank or generated one) is another one. A frame that cannot be read is another one. */
export function ownPageOnly (page: FramedPage): boolean {
  try {
    const own = originFromUrl(page.getURL())
    return own !== null && page.mainFrame.framesInSubtree.every((frame) => originFromUrl(frame.url) === own)
  } catch {
    return false
  }
}
