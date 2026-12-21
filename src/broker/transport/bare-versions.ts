// `orivon.bare.versions` (provisional): a plain value the page has when it loads, so the preload asks for it
// synchronously, as `embed.ts` asks for its script. It is the version of the runtime Orivon pins for this system, which
// a build knows without touching the disk, and it carries nothing a page could not learn by running a worker.

import { BARE_VERSIONS_CHANNEL } from '../../main/channels.js'
import type { IpcMainOnLike } from './ipc.js'

/** What the preload reads: `{ bare: '1.40.2' }`, or null where no runtime is pinned for this platform. */
export type BareVersions = { readonly bare: string } | null

export function registerBareVersionsIpc (ipc: IpcMainOnLike, version: () => string | null): void {
  ipc.on(BARE_VERSIONS_CHANNEL, (event) => {
    const bare = version()
    event.returnValue = bare === null ? null : { bare }
  })
}
