// How the build's list names the Nym package, apart from the door because the build reads the list in plain Node: the site its tunnel is added
// from, what it takes over from an earlier version, and who publishes it.
import type { PacketListing } from '../../main/shipped-bundle/packet.js'
import { NYM_ID, NYM_PACKAGE } from './declaration.js'
import { PREFERENCE_FILE } from './settings.js'

export const NYM_PACKET: PacketListing = {
  name: NYM_PACKAGE,
  address: 'nym.orivon.eth',
  ids: [NYM_ID],
  starts: { [NYM_ID]: { active: true } },
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
  carries: [
    // The sites an earlier version's built-in tunnel carried keep the key and the profile session they are stored under.
    { tunnel: 'nym', session: 'tunnel-profile', to: NYM_ID },
    { setting: 'network.nym.privacy', to: NYM_ID },
    { keeps: 'network.nym.enabled' }
  ],
  preferenceFiles: [PREFERENCE_FILE]
}
