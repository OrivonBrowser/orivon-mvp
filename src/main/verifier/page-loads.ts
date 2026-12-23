// How a page load and the verifier host's life meet: which loads the host's going away cut, to be made again
// (cut-loads.ts). No `electron` import beyond types.

import { CutLoads, watchCutLoads } from './cut-loads.js'
import type { App } from 'electron'

export type PageAsked = (details: { readonly url: string, readonly method: string, readonly webContentsId?: number | undefined }) => void

export interface PageLoadDeps {
  /** Whether a host is on its way up. */
  readonly hostComing: () => boolean
}

export interface VerifierPageLoads {
  /** A page was asked for. */
  readonly asked: PageAsked
  /** The running host has gone, asleep or failed: a load it cut is told apart by this. */
  readonly hostLost: () => void
  readonly watch: (app: Pick<App, 'on'>) => void
}

export function verifierPageLoads ({ hostComing }: PageLoadDeps): VerifierPageLoads {
  let lost = 0
  const cutLoads = new CutLoads({ hostsLost: () => lost, hostComing })
  return {
    asked: (page) => { cutLoads.requested(page) },
    hostLost: () => { lost++ },
    watch: (app) => { watchCutLoads(app, cutLoads) }
  }
}
