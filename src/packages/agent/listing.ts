// How the build's list names the agent package, and what an earlier version kept for the agent it shipped that the package takes over. Apart from the door
// because the build reads the list in plain Node, and the door is tied to Electron through the move of the agent's storage.
import type { PacketListing } from '../../main/shipped-bundle/packet.js'
import { AGENT_ADDRESS, AGENT_DECLARATION_ID } from './integration/declaration.js'

/** The row and the address an earlier version ran the agent it shipped under. */
export const EARLIER_AGENT_ROW = 'builtin:orivon-agent'
export const EARLIER_AGENT_ORIGIN = 'https://agent.orivon.invalid'

/** The package `orivon.agent` as the build pre-installs it: the site `agent.orivon.eth`, its one agent added, published by the account that controls `orivon.eth`'s names. */
export const AGENT_PACKET: PacketListing = {
  name: 'agent',
  address: AGENT_ADDRESS,
  ids: [AGENT_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
  // An earlier version ran the agent as a row of its own: the person's switch, private windows, what they allowed and the mode they chose go to the row that took over.
  carries: [{ builtIn: EARLIER_AGENT_ROW, earlierOrigin: EARLIER_AGENT_ORIGIN, declaration: AGENT_DECLARATION_ID }]
}
