// The settings an earlier build kept that the build's packets took over: the setting that switched a row (`RowCarry.setting`) and the setting a page is lent once (`SettingCarry`). The
// settings file keeps them until the carry has read them (`../integrations/migrate-carried-settings.ts` for a row, `../integration-host/carry-offer.ts` for a page), so a person's choice is
// not lost before what took it over is there. A carry may name only a key no setting of this build is, and a key a page is lent is named by that one carry alone: a listing that names a
// setting the person still has, one the registry keeps for itself, or a key twice is refused here, for every reader of the listing, so the setting keeps reading as the person's.
// A file of its own, so the settings reader asks for nothing but the keys.
import { PREINSTALLED_PACKETS } from '../../packages/preinstalled.js'
import { isDoorCarry, isRowCarry, isSettingCarry } from '../shipped-bundle/packet.js'
import type { PacketListing } from '../shipped-bundle/packet.js'
import { isSettingKey } from './schema.js'

/** The settings the registry of integrations took over by name, whose values the file keeps for the registry's own migrations: no carry may name them. */
export const REGISTRY_RETIRED_KEYS: readonly string[] = ['web3.scoreProvider', 'web3.loadOrder']

/** Whether a carry may name `key`: it is no setting of this build and none the registry keeps. */
const nameable = (key: string): boolean => key !== '' && !isSettingKey(key) && !REGISTRY_RETIRED_KEYS.includes(key)

/** The keys the packets' carries name that are accepted, by what takes each over. */
export interface CarriedKeys {
  /** The settings that switched a row: more than one row may name the same one, since one setting switched several of an earlier build's rows. */
  readonly rows: ReadonlySet<string>
  /** The settings a page is lent: each is named by one carry of the build and by no row's. */
  readonly pages: ReadonlySet<string>
  /** The settings a package's own door reads and drops. */
  readonly doors: ReadonlySet<string>
}

export function carriedKeysOf (packets: readonly PacketListing[] = PREINSTALLED_PACKETS): CarriedKeys {
  const named = new Set<string>()
  const lent = new Map<string, number>()
  const kept = new Set<string>()
  for (const packet of packets) {
    for (const carry of packet.carries ?? []) {
      if (isDoorCarry(carry)) kept.add(carry.keeps)
      else if (isSettingCarry(carry)) lent.set(carry.setting, (lent.get(carry.setting) ?? 0) + 1)
      else if (isRowCarry(carry) && carry.setting !== undefined) named.add(carry.setting.key)
    }
  }
  return {
    rows: new Set([...named].filter((key) => nameable(key) && !lent.has(key))),
    pages: new Set([...lent].filter(([key, count]) => count === 1 && nameable(key) && !named.has(key)).map(([key]) => key)),
    doors: new Set([...kept].filter((key) => nameable(key) && !named.has(key) && !lent.has(key)))
  }
}

export function carriedSettingsOf (packets: readonly PacketListing[] = PREINSTALLED_PACKETS): readonly string[] {
  const { rows, pages, doors } = carriedKeysOf(packets)
  return [...rows, ...pages, ...doors]
}
