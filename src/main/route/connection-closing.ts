// Closes what a session kept open when the answer a connection was made under no longer holds: when the rows that answer names move, every session's connections, and when one host is
// answered another way, those of the sessions on the route it was decided on. Electron-free over the controller's two calls; `route-subsystem.ts` wires it once.

import type { NameRouter } from '../../protocols/name-router.js'
import type { RouteController } from './route-controller.js'

/** `report` is told why a close failed: the connections stay open, which the next change tries again. */
export function closeConnectionsOnChange (router: Pick<NameRouter, 'onRowsChange' | 'onDecisionChange'>, controller: Pick<RouteController, 'closeConnections' | 'closeConnectionsOn'>, report: (message: string, error: unknown) => void): void {
  // A move, a switch, a revoke or an install changes who answers a name: what a session kept open for one is closed, so the next load asks the chain again.
  router.onRowsChange(() => { void controller.closeConnections().catch((error: unknown) => { report('connections kept open could not be closed after a change of names', error) }) }) // orivon:floating-ok -- the catch is the report
  // A host answered another way than a connection kept open for it was: the marks the stamp now allows or strips would reach the wrong server.
  router.onDecisionChange(({ route }) => { void controller.closeConnectionsOn(route).catch((error: unknown) => { report('connections kept open could not be closed after a host was answered another way', error) }) }) // orivon:floating-ok -- the catch is the report
}
