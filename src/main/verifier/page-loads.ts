// How a page load and the verifier host's life meet: what a page asked for does to the checkpoint and waits for before it
// connects, and which loads the host's going away cut, to be made again (cut-loads.ts). No `electron` import beyond types.

import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { CutLoads, watchCutLoads } from './cut-loads.js'
import type { PageLoads } from './session-checks.js'
import { watchWaitingPages } from './waiting-pages.js'
import type { App } from 'electron'

export interface PageLoadDeps {
  readonly renewal: { readonly hurry: () => void, readonly renewForHost: () => Promise<void> | undefined }
  /** Whether a host is on its way up. */
  readonly hostComing: () => boolean
  /** A page was asked for in the tab with these web contents. */
  readonly pageAsked: (contentsId: number | undefined) => void
}

export interface VerifierPageLoads extends PageLoads {
  /** The running host has gone, asleep or failed: a load it cut is told apart by this. */
  readonly hostLost: () => void
  readonly watch: (app: Pick<App, 'on'>) => void
}

export function verifierPageLoads ({ renewal, hostComing, pageAsked }: PageLoadDeps): VerifierPageLoads {
  let lost = 0
  const cutLoads = new CutLoads({ hostsLost: () => lost, hostComing })
  return {
    asked: (page) => {
      // A page asked for (typed, reloaded, Try again) ends the wait after a failed checkpoint fetch.
      renewal.hurry()
      cutLoads.requested(page)
      pageAsked(page.webContentsId)
    },
    // A name the light client proves waits for a checkpoint being asked for; an address needs none.
    waitsFor: (url) => {
      const namespace = BUILTIN_ADDRESSES.servedName(new URL(url).hostname)?.namespace
      return namespace === undefined || namespace.endsWith(':') ? undefined : renewal.renewForHost()
    },
    hostLost: () => { lost++ },
    watch: (app) => {
      watchCutLoads(app, cutLoads)
      watchWaitingPages(app)
    }
  }
}
