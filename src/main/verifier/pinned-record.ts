// The record an installed app was installed from, as the loader's pins say. The loader's subsystem owns the pins and says how to read
// them; the host's requests ask here, and get none until it has.
import type { RecordType } from '../../protocols/resolution/records.js'

let pinnedRecordChoice: (origin: string) => Promise<RecordType | undefined> = async () => undefined

/**
 * Tells the verifier which record each installed app came from. A mount of the name of an app that has a pin (an update check, the
 * apply of an offer) then follows that record and no other. Set once, by the loader's subsystem, which owns the pins.
 */
export function configurePinnedRecord (pinnedRecordOf: (origin: string) => Promise<RecordType | undefined>): void {
  pinnedRecordChoice = pinnedRecordOf
}

/** The record the app installed at `origin` came from; none for a site that has no pin. */
export const pinnedRecordOf = async (origin: string): Promise<RecordType | undefined> => await pinnedRecordChoice(origin)
