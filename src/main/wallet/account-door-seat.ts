// Where the Account's door for a site's own integrations is kept once the wallet has made it. The integration host's channel reads it when a host
// asks for the Account, and the wallet starts after the host does, so neither names the other.
import type { AccountDoorSeat } from '../integration-host/channel-hub.js'

let seated: AccountDoorSeat | undefined

export function seatAccountDoor (door: AccountDoorSeat | undefined): void {
  seated = door
}

/** The door, or undefined while the wallet has not made it (and in a build with no wallet). */
export const accountDoor = (): AccountDoorSeat | undefined => seated

