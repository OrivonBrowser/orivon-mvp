// The settings an earlier build kept that the build's packets took over: the setting that switched a row (`RowCarry.setting`) and the setting a page is lent once (`SettingCarry`). The
// settings file keeps them until the carry has read them (`../integrations/migrate-carried-settings.ts` for a row, `../integration-host/carry-offer.ts` for a page), so a person's choice is
// not lost before what took it over is there. A file of its own, so the settings reader asks for nothing but the keys.
import { PREINSTALLED_PACKETS } from '../../packages/preinstalled.js'
import { isRowCarry, isSettingCarry } from '../shipped-bundle/packet.js'
import type { PacketListing } from '../shipped-bundle/packet.js'

export function carriedSettingsOf (packets: readonly PacketListing[] = PREINSTALLED_PACKETS): readonly string[] {
  return [...new Set(packets.flatMap((packet) => (packet.carries ?? []).flatMap((carry) => isSettingCarry(carry) ? [carry.setting] : isRowCarry(carry) && carry.setting !== undefined ? [carry.setting.key] : [])))]
}
