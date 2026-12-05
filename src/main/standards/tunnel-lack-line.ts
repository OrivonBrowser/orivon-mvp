// What the router says when a call that serves a tunnel finds no provider that holds a call to it (Rule 19): one line for each code and tunnel, naming the two and never a site, a name or a party.
// A node on a tunnel by the person's setting that uses IPFS, Swarm or a code of the data sources is refused `unavailable` this way, as any call that serves a tunnel none of the code's rows holds. No Electron.
import { BoundedNotes } from '../diagnostics/problem-hook.js'
import type { TunnelKind } from '../route/route-state.js'

/**
 * The saying of the line, for `say` (nothing is said when there is none). A pair is said once; `BoundedNotes` forgets the oldest past `REMEMBERED_NOTES` pairs, which then say their line again, so
 * what is kept never grows with the codes asked.
 */
export function createTunnelLackLine (say: ((line: string) => void) | undefined): (moduleCode: string, tunnel: TunnelKind) => void {
  const told = new BoundedNotes()
  return (moduleCode, tunnel) => {
    if (say === undefined) return
    const key = `${moduleCode}\n${tunnel}`
    told.once(key, () => {
      say(`[standards] no provider of ${moduleCode} holds a call in the ${tunnel} tunnel: a call of it that serves that tunnel is refused unavailable`)
      return key
    })
  }
}
