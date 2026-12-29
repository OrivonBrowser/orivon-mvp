// The one door core uses to reach the agent package: the listing that names its site among the packets this build pre-installs, and the move of what the agent
// kept at its earlier address, lent once to the host of its new one. Nothing else under src/packages/agent/ is imported from outside it. Tied to Electron.
import { AGENT_DECLARATION_ID, AGENT_ORIGIN } from '../integration/declaration.js'
import { lendAgentCarry } from './carry-lend.js'

export { AGENT_PACKET } from '../listing.js'

/** Lends the host of the agent the move of its kept data (`./carry.ts`). Called once, before anything can start a host. */
export function registerAgentPackage ({ folder, isPrivate }: { readonly folder: string, readonly isPrivate: boolean }): void {
  lendAgentCarry({ folder, isPrivate, to: { origin: AGENT_ORIGIN, declarationId: AGENT_DECLARATION_ID } })
}
