// The sheet that asks the person for their yes before a folder a site keeps is announced to the network: it names the site (the panel's header),
// the folder by the short form it has on its preview, where it will be reachable, whose address visitors and the network will see, that the sites
// published from this browser can be linked to each other, and that the announce cannot be taken back, and carries a link that opens the sealed preview of exactly that folder. Pure over what it is
// given, so it is unit tested with no window.

import type { QuestionSpec } from '../shell/question/question-spec.js'
import { shortCid } from '../preview/preview-rules.js'

/** The button numbers. The panel draws the way out first, and the main answer is the one that is not. */
export const NOT_NOW = 0
export const PUBLISH = 1

/**
 * Whether the browser asks before it announces a folder. On: the person is asked once for each site and folder, with a link to a preview of exactly
 * that folder, before the first announce, and the answer is this line and the tests that name it.
 */
export const ASK_BEFORE_ANNOUNCE = true

export const TITLE = 'Publish this site?'
export const PREVIEW_LINK = 'Open a preview of what will be published'

/** How a site is reached directly: through a port the router opens, or, when it opens none, through a hole punched in it. */
export const PUNCHED_WAY = 'directly, through a port your router opens or, when it opens none, a hole punched in it'

/** What the sheet adds when the person has connected a pinning service: it is asked to keep a copy, and the person pays it. */
export const SERVICE_MESSAGE = ' Your pinning service will also be asked to keep a copy, so the site stays reachable while this computer is off.'

/** How a site announced from this computer is reached: through a router port this browser opens, through a relay the person named, or both. */
export interface Ways {
  readonly relay: boolean
  readonly port: boolean
  /** When the router opens no port, a hole is punched in it with the help of a public relay. Meaningful only with `port`. */
  readonly punch?: boolean
}

/** What the sheet says of the address visitors and the network see, in plain words: the line the person reads before they publish. */
export function addressLine (ways: Ways): string {
  if (!ways.port) return "Visitors do not see this computer's internet address, but the relay you set does, and every visit."
  return `Visitors and the network will see this computer's public internet address. ${ways.relay ? 'The relay you set hides it from the visitors who come through it, and sees it itself.' : 'A relay you name in Settings hides it from visitors, and sees it itself.'}`
}

/** The sheet for the folder `cid`, asked on behalf of the page at `origin` (the panel names it in its header); `service` is the host of the pinning service a copy is kept at. */
export function yesSheet (cid: string, origin: string | undefined, service?: string, ways: Ways = { relay: true, port: false }): QuestionSpec {
  const direct = ways.port && ways.punch === true ? PUNCHED_WAY : 'directly once your router opens a port for it'
  const through = ways.port ? `${direct}${ways.relay ? ', or through the relay you set' : ''}` : 'through the relay you set'
  return {
    kind: 'consent',
    warning: true,
    title: TITLE,
    ...(origin === undefined ? {} : { origin }),
    message: `This site wants to announce a folder it keeps on this computer to the IPFS network, so anyone with its address can fetch it.${service === undefined ? '' : SERVICE_MESSAGE}`,
    detail: addressLine(ways),
    facts: [
      `Folder: ${shortCid(cid)}`,
      `Reachable: from this computer, ${through}, while Orivon is running${service === undefined ? '' : `. A copy is kept at ${service}, your pinning service: it holds everything in this folder, and you pay it`}`,
      `Linkable: every site you publish from this browser is announced under one identity${ways.relay ? ', and the relay sees every visitor' : ''}`,
      'It cannot be taken back: copies other people fetch stay with them'
    ],
    link: PREVIEW_LINK,
    buttons: ['Not now', 'Publish'],
    cancelId: NOT_NOW,
    guarded: [PUBLISH],
    focus: NOT_NOW
  }
}
