// The settings an earlier build kept that the rows of the build's packets took over (`RowCarry.setting`). The settings file keeps them until the carry has
// read them (`../integrations/migrate-carried-settings.ts`), so a person's choice is not lost before the row that took it over is there. A file of its own, so the
// settings reader asks for nothing but the keys.
import { PREINSTALLED_PACKETS } from '../../packages/preinstalled.js'
import { isRowCarry } from '../shipped-bundle/packet.js'
import type { PacketListing } from '../shipped-bundle/packet.js'

export function carriedSettingsOf (packets: readonly PacketListing[] = PREINSTALLED_PACKETS): readonly string[] {
  return [...new Set(packets.flatMap((packet) => (packet.carries ?? []).filter(isRowCarry).flatMap((carry) => carry.setting === undefined ? [] : [carry.setting.key])))]
}
