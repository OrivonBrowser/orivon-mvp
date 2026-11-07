// The sheet that asks the person for their yes before a folder a site keeps is announced to the network: it names the site (the panel's header),
// the folder by the short form it has on its preview, where it will be reachable, that the sites published from this browser can be linked to each
// other, and that the announce cannot be taken back, and carries a link that opens the sealed preview of exactly that folder. Pure over what it is
// given, so it is unit tested with no window.

import type { QuestionSpec } from '../shell/question/question-spec.js'
import { shortCid } from '../preview/preview-rules.js'

/** The button numbers. The panel draws the way out first, and the main answer is the one that is not. */
export const NOT_NOW = 0
export const PUBLISH = 1

/**
 * Whether the browser asks before it announces a folder. On. How often it asks (the first announce of every folder, or once per site) is
 * provisional until the owner settles it; the answer is this line and the tests that name it.
 */
export const ASK_BEFORE_ANNOUNCE = true

export const TITLE = 'Publish this site?'
export const PREVIEW_LINK = 'Open a preview of what will be published'

/** The sheet for the folder `cid`, asked on behalf of the page at `origin` (the panel names it in its header). */
export function yesSheet (cid: string, origin: string | undefined): QuestionSpec {
  return {
    kind: 'consent',
    warning: true,
    title: TITLE,
    ...(origin === undefined ? {} : { origin }),
    message: `This site wants to announce a folder it keeps on this computer to the IPFS network, so anyone with its address can fetch it.`,
    facts: [
      `Folder: ${shortCid(cid)}`,
      'Reachable: from this computer, through the relay you set, while Orivon is running',
      'Linkable: every site you publish from this browser is announced under one identity, and the relay sees every visitor',
      'It cannot be taken back: copies other people fetch stay with them'
    ],
    link: PREVIEW_LINK,
    buttons: ['Not now', 'Publish'],
    cancelId: NOT_NOW,
    guarded: [PUBLISH],
    focus: NOT_NOW
  }
}
