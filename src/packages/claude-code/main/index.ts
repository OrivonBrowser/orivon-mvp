// The one door core uses to reach the Claude Code package: the listing of its packet, and the drop of what an earlier version kept (`./earlier.ts`). Nothing else under src/packages/claude-code/ is imported from outside it.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { EARLIER_CONNECTION_FILE } from '../carry-wire.js'
import { CLAUDE_CODE_ADDRESS, CLAUDE_CODE_DECLARATION_ID } from '../integration/declaration.js'

export { dropEarlierConnection } from './earlier.js'
export type { EarlierInputs } from './earlier.js'

/** The package as a packet: its site is added from `claude-code.orivon.eth`. The build carries it and no start adds it: the grant to run a program is asked of the person. */
export const CLAUDE_CODE_PACKET: PacketListing = {
  name: 'claude-code',
  address: CLAUDE_CODE_ADDRESS,
  ids: [CLAUDE_CODE_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
  carries: [{ file: EARLIER_CONNECTION_FILE, to: CLAUDE_CODE_DECLARATION_ID }]
}
