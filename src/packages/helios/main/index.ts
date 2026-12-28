// The one door core uses to reach the Helios package: the listing that names it among the packets this build pre-installs, and the carry of the earlier server settings and switch: the lend before the standards install, the switch after it,
// and the noting of the servers' addresses for the log and report scrub, from the lend until the run ends.
// Nothing else under src/packages/helios/ is imported from outside it. Not tied to Electron: the build imports it to make the packet's files.
import { originOf } from '../../../main/integrations/install-entry-points.js'
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { HELIOS_ADDRESS, HELIOS_DECLARATION_ID } from '../integration/declaration.js'
import { carryEarlierSwitch, lendEarlierSettings, noteEarlierServers, watchEarlierServers } from './carry.js'
import type { CarryDeps, SwitchDeps } from './carry.js'
import { CHAIN_FIXTURE_NODE } from './fixture-node.js'
import { lendHeldChoice } from './hold.js'
import { installReportSection } from './report-section.js'

/** How a test build's stand-in answers Ethereum's node codes from an endpoint a suite gives. */
export const HELIOS_FIXTURE_NODE = CHAIN_FIXTURE_NODE

/** The Helios package as the build lists it: the site `helios.orivon.eth`, its one declaration added, published by the account that controls `orivon.eth`'s names. */
export const HELIOS_PACKET: PacketListing = {
  name: 'helios',
  address: HELIOS_ADDRESS,
  ids: [HELIOS_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}

export interface HeliosInputs extends Pick<CarryDeps, 'settings' | 'say' | 'refuse' | 'note'>, Pick<SwitchDeps, 'rows' | 'switchOff'> {
  /** A private session carries nothing and forgets nothing: its settings are held to the defaults. */
  readonly isPrivate: boolean
}

/**
 * Adds the package's section to the bug report and takes what its page tells of the reads it answers (`./report-section.ts`). Lends the package's page the earlier server settings, which its first start carries into the page's storage, and the chains whose choice this process is held to (a private window held to
 * Nym), which its pages then leave to Orivon's servers. Needs no row, so core calls it before anything can start a host: a host that started before the lend would find the door with no offer, and
 * Ethereum's client would start on Orivon's servers for a person who chose their own. The addresses those settings hold are noted for the log and report scrub here too, in a private session as in
 * any other, and again at each change of them: the browser keeps its copy until the page confirms the carry, and a carry that failed leaves it.
 */
export function lendHeliosSettings ({ isPrivate, settings, say, refuse, note }: HeliosInputs): void {
  installReportSection(HELIOS_PACKET.name, originOf(HELIOS_PACKET))
  lendHeldChoice(settings, originOf(HELIOS_PACKET))
  watchEarlierServers(settings, note)
  if (isPrivate) return
  lendEarlierSettings({ settings, say, refuse, note, origin: originOf(HELIOS_PACKET) })
}

/** Notes the earlier servers' secrets as the settings stand now: core calls it once the settings file is read, before which every setting reads as its default and the lend noted nothing. */
export function noteHeliosServers ({ settings, note }: Pick<HeliosInputs, 'settings' | 'note'>): void {
  noteEarlierServers(settings, note)
}

/** Carries the earlier switch into the package's rows, which exist once the standards have installed. */
export function carryHeliosSwitch ({ isPrivate, settings, say, rows, switchOff }: HeliosInputs): void {
  if (isPrivate) return
  carryEarlierSwitch({ settings, say, origin: originOf(HELIOS_PACKET), rows, switchOff })
}
