// How a site's panel words the folders it published: where each is announced and, with a pinning service set, what that service holds of it. Pure over the
// status the main process sends, so a test hands it plain objects.

import type { PublishedFolder } from '../../../../main/web3site-data/web3site-data-domain.js'

/** How a published folder reads on the site's panel: where it is announced and, with a pinning service set, what that service holds, with the tone the second part is drawn in. */
export function publishedWords (folder: PublishedFolder, service: string | undefined): { readonly announce: string, readonly pin: string | undefined, readonly tone: 'ok' | 'waiting' | 'bad' | 'none' } {
  const announce = folder.announced === 'yes' ? 'Announced' : folder.announced === 'pending' ? 'Announced, and no peer has taken the record yet' : 'Not announced'
  if (service === undefined) return { announce, pin: undefined, tone: 'none' }
  const why = folder.reason === undefined || folder.reason === '' ? '' : `: ${folder.reason}`
  switch (folder.pin) {
    case 'queued': return { announce, pin: `Queued at ${service}`, tone: 'waiting' }
    case 'pinning': return { announce, pin: `${service} is fetching it${why}`, tone: 'waiting' }
    case 'pinned': return { announce, pin: `Kept at ${service}`, tone: 'ok' }
    case 'failed': return { announce, pin: `Not kept at ${service}${why}`, tone: 'bad' }
    case 'unknown': return { announce, pin: `Not checked at ${service}${why}`, tone: 'waiting' }
    case 'none': return { announce, pin: `${service} holds no copy of it`, tone: 'bad' }
  }
}

/** The line under the folders of a site that has a pinning service, until every one of them is kept there. */
export const KEEP_ON_WORDS = 'Keep this computer on until a folder shows as kept: the service fetches it from here.'
