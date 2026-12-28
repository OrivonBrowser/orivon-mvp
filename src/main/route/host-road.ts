// Whether the requests made with no session (the verifier host's own: a gateway, an Ethereum node, a checkpoint, a DNS-over-HTTPS server) leave by a front that
// decides a name on the integration path, or by the computer's own setting, and the port of the shared front when that is the one they are pointed at. The
// controller tells it (`app-requests.ts`, `road`); the verifier tells its host. Not carried until the controller says otherwise. Electron-free.

let carried = false
let port: number | undefined
const listeners = new Set<(carried: boolean) => void>()

/** Called by the controller: `false` before the setting that ends a front's road is made, `true` once the setting that begins it has ended, with the shared front's port when the setting names it. A repeat tells no listener. */
export function noteHostRoad (next: boolean, frontPort?: number): void {
  port = next ? frontPort : undefined
  if (next === carried) return
  carried = next
  for (const listener of [...listeners]) listener(next)
}

/** Whether the requests leave by a front that decides a name on the integration path now. */
export const hostRoadCarried = (): boolean => carried

/** The shared front's port while the requests are pointed at it, and nothing while they are on any other road. */
export const hostRoadFrontPort = (): number | undefined => port

/** Calls `listener` at each change of the road, from now on. Returns how to stop. */
export function onHostRoad (listener: (carried: boolean) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
