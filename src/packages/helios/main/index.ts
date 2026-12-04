// The one door core uses to reach the Helios package: the listing that names it among the packets this build pre-installs, and the carry of the earlier server settings and switch that the
// standards install starts. Nothing else under src/packages/helios/ is imported from outside it. Not tied to Electron: the build imports it to make the packet's files.
import { originOf } from '../../../main/preinstalled/snapshot.js'
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { HELIOS_ADDRESS, HELIOS_DECLARATION_ID } from '../integration/declaration.js'
import { carryEarlierSwitch, lendEarlierSettings } from './carry.js'
import type { CarryDeps, SwitchDeps } from './carry.js'

/** The Helios package as the build lists it: the site `helios.orivon.eth`, its one declaration added, published by the account that controls `orivon.eth`'s names. */
export const HELIOS_PACKET: PacketListing = {
  name: 'helios',
  address: HELIOS_ADDRESS,
  ids: [HELIOS_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}

export interface HeliosInputs extends Pick<CarryDeps, 'settings' | 'say' | 'refuse'>, Pick<SwitchDeps, 'rows' | 'switchOff'> {
  /** A private session carries nothing and forgets nothing: its settings are held to the defaults. */
  readonly isPrivate: boolean
}

/** Starts the package's main side: the earlier server settings are carried into the package's page by its first start, and the earlier switch into its row. */
export function installHeliosPackage ({ isPrivate, settings, say, refuse, rows, switchOff }: HeliosInputs): void {
  if (isPrivate) return
  const origin = originOf(HELIOS_PACKET)
  lendEarlierSettings({ settings, say, refuse, origin })
  carryEarlierSwitch({ settings, say, origin, rows, switchOff })
}
