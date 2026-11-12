// Lets an end-to-end spec read pages from fixture websites on this computer, and read back what the page reader recorded, from Node code already in the
// process (Playwright's `evaluate()`). The address check refuses this computer, so a fixture website is named here: for those names alone the check is
// told a public address, and the request itself still goes where the run's resolver rules send it, which is this computer, so a connection to one of them
// is let through. A name given as a rebinding one is told a public address by the check alike, but its connection is judged as any: the run's resolver
// rules send it to this computer, as a name whose answer changed after the check would. A spec may also open the road through a proxy on this computer, which is refused otherwise. A name given as an inside one is told this computer's address, as a name that leads there would be, for a run whose resolver rules cannot say so (a rule that rewrites the port has no address to give the lookup). A loopback or private address written out is refused as ever. A Swarm node the person names by one of these names is judged the same way (`../swarm-publish/install-publisher.ts`), and so is a hosted model or pinning service (`../route/hosted-road.ts`). Never wired to a page, an IPC channel or a preload, and compiled out of an ordinary build: the same flag and reasoning as ./dev-grant.ts.
// scripts/check-dev-grant-absent.mjs looks for `__orivonDevWebFetch`.
import { hostedRoadsReading } from '../diagnostics/hosted-road-hook.js'
import type { HostedRoadsReading } from '../diagnostics/diagnostics-facts.js'
import type { RecordedRead } from '../standards/web-fetch/fetch-record.js'
import type { WebFetch } from '../standards/web-fetch/web-fetch-provider.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** The address the check is told for a fixture name: a public one, so the name passes where a real name that resolved there would. */
const PUBLIC_ADDRESS = '93.184.216.34'

/** The address the check is told for a name that leads to this computer. */
const INSIDE_ADDRESS = '127.0.0.1'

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

let names: ReadonlySet<string> = new Set()
let rebinding: ReadonlySet<string> = new Set()
let inside: ReadonlySet<string> = new Set()
let ports: readonly string[] = []
let proxyRoadOpen = false

/** The address the check is told for `name`, if a spec named it a fixture, a rebinding name or an inside one. Always undefined in a build without the seam. */
export function fixtureAddress (name: string): readonly string[] | undefined {
  if (!SEAM_ENABLED) return undefined
  if (inside.has(name)) return [INSIDE_ADDRESS]
  return names.has(name) || rebinding.has(name) ? [PUBLIC_ADDRESS] : undefined
}

/** Whether a connection to this computer is what the request for `url` is meant to make, because a spec named its website a fixture. Always false in a build without the seam. */
export function fixtureConnects (url: string): boolean {
  if (!SEAM_ENABLED) return false
  try {
    return names.has(new URL(url).hostname)
  } catch {
    return false
  }
}

/** The ports a spec allowed beside 443. Always empty in a build without the seam. */
export function fixturePorts (): readonly string[] {
  return SEAM_ENABLED ? ports : []
}

/** Whether a spec opened the road through a proxy on this computer. Always false in a build without the seam. */
export function fixtureOpensProxyRoad (): boolean {
  return SEAM_ENABLED && proxyRoadOpen
}

/** Puts the hook on `globalThis` in a build that carries the seam. */
export function exposeWebFetchForTests (webFetch: WebFetch): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevWebFetch = {
    fixtures: (fixtureNames, fixturePortList, rebindingNames = [], insideNames = []) => {
      names = new Set(fixtureNames)
      rebinding = new Set(rebindingNames)
      inside = new Set(insideNames)
      ports = [...fixturePortList]
    },
    openProxyRoad: (open) => { proxyRoadOpen = open },
    reads: () => webFetch.record.entries(),
    answers: () => webFetch.answers.counts(),
    hostedRoads: () => hostedRoadsReading()
  }
}
