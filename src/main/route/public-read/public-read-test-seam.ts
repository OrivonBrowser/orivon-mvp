// Test builds only: the fixture websites an end-to-end spec names, so a read of a public page can be made to a server on this computer. The address check refuses this
// computer, so a fixture website is named here: for those names alone the check is told a public address, and the request itself still goes where the run's resolver
// rules send it, which is this computer, so a connection to one of them is let through. A name given as a rebinding one is told a public address by the check alike, but
// its connection is judged as any: the run's resolver rules send it to this computer, as a name whose answer changed after the check would. A name given as an inside one
// is told this computer's address, as a name that leads there would be, for a run whose resolver rules cannot say so (a rule that rewrites the port has no address to give
// the lookup). A spec may also open the road through a proxy on this computer, which is refused otherwise. A loopback or private address written out is refused as ever.
// The state is set through `../../dev/dev-web-fetch.ts`, the one hook a spec reaches. Gated on the same compiled-in flag as ../../dev/dev-grant.ts, so an ordinary build
// carries none of it (scripts/guards/dev-grant-absent.mjs looks for `__orivonDevWebFetch`).

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** The address the check is told for a fixture name: a public one, so the name passes where a real name that resolved there would. */
const PUBLIC_ADDRESS = '93.184.216.34'

/** The address the check is told for a name that leads to this computer. */
const INSIDE_ADDRESS = '127.0.0.1'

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

/** Replaces what a spec named: the fixture websites, the ports beside 443 a page may name, the rebinding names and the names that lead inside. Does nothing in a build without the seam. */
export function setFixtureWebsites (fixtureNames: readonly string[], fixturePortList: readonly string[], rebindingNames: readonly string[], insideNames: readonly string[]): void {
  if (!SEAM_ENABLED) return
  names = new Set(fixtureNames)
  rebinding = new Set(rebindingNames)
  inside = new Set(insideNames)
  ports = [...fixturePortList]
}

/** Lets a read go through a proxy on this computer, as the constant that opens that road does. Does nothing in a build without the seam. */
export function setProxyRoadOpen (open: boolean): void {
  if (SEAM_ENABLED) proxyRoadOpen = open
}
