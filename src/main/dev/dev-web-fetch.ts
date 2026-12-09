// Lets an end-to-end spec read pages from fixture websites on this computer, and read back what the page reader recorded, from Node code already in the
// process (Playwright's `evaluate()`). The websites a spec names, and what the address check is told of them, are kept by
// `../route/public-read/public-read-test-seam.ts`, which every read of a public page asks; this file is the one hook that sets them. A Swarm node the person names by one of
// these names is judged the same way (`../../packages/swarm/main/publishing/install-publisher.ts`), and so is a hosted model or pinning service (`../route/hosted-road.ts`). Never wired to a
// page, an IPC channel or a preload, and compiled out of an ordinary build: the same flag and reasoning as ./dev-grant.ts.
// scripts/guards/dev-grant-absent.mjs looks for `__orivonDevWebFetch`.
import { hostedRoadsReading } from '../diagnostics/hosted-road-hook.js'
import type { HostedRoadsReading } from '../diagnostics/diagnostics-facts.js'
import { setFixtureWebsites, setProxyRoadOpen } from '../route/public-read/public-read-test-seam.js'
import type { RecordedRead } from '../standards/web-fetch/fetch-record.js'
import type { WebFetch } from '../standards/web-fetch/web-fetch-provider.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevWebFetchHook {
  /** Names the check treats as public (and whose connection to this computer is let through), the ports beside 443 a page may name, names the check treats as public whose connection is judged as any, and names the check is told lead to this computer. Replaces what was set. */
  fixtures: (names: readonly string[], ports: readonly string[], rebinding?: readonly string[], inside?: readonly string[]) => void
  /** Lets a read go through a proxy on this computer, as the constant that opens that road does. Off until a spec turns it on. */
  openProxyRoad: (open: boolean) => void
  /** The reads as recorded now, oldest first. */
  reads: () => readonly RecordedRead[]
  /** How many answers are kept, and how many of them could not be read. */
  answers: () => { readonly allowed: number, readonly unreadable: number, readonly blocked: boolean, readonly refusedAll: number }
  /** What the report states of the requests the hosted roads refused, as the report reads it. */
  hostedRoads: () => HostedRoadsReading
}

declare global {
  var __orivonDevWebFetch: DevWebFetchHook | undefined
}

/** Puts the hook on `globalThis` in a build that carries the seam. */
export function exposeWebFetchForTests (webFetch: WebFetch): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevWebFetch = {
    fixtures: (fixtureNames, fixturePortList, rebindingNames = [], insideNames = []) => { setFixtureWebsites(fixtureNames, fixturePortList, rebindingNames, insideNames) },
    openProxyRoad: (open) => { setProxyRoadOpen(open) },
    reads: () => webFetch.record.entries(),
    answers: () => webFetch.answers.counts(),
    hostedRoads: () => hostedRoadsReading()
  }
}
