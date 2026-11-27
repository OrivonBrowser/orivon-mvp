// A private session's integrations are copies of the opening profile's, taken once. This keeps them from outliving what the person does
// to the originals in the meantime, in one direction only: a copy ends when its source row is removed, switched off or no longer allowed
// in private windows, and its USB and camera grants end when the source's do. A built-in standard's row follows the same way: the switch the person
// turns off in the profile is turned off here, because a standard that is off is served to no one and a window that kept it on would still
// serve it. That edit is made in memory, so everything that reacts to the person's own switch reacts to it (the devices are forgotten, the
// open panel closes, the host leaves). Nothing is ever given back: a source that was switched on again, or granted more, changes no copy.
// The source is read with `readInstalledFileIfPresent`, `readStoredGrantsIfPresent` and `readBuiltInChoicesIfPresent`; a file that is
// missing or cannot be read says nothing, because the window that opened a private one may have closed and taken its folder with it.
import { statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { setState } from '../../integrations/registry-edit.js'
import { allowedInPrivateWindows } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { CAMERA_GRANT_ID, HID_GRANT_ID } from '../../standards/risk-table.js'
import { readStoredGrantsIfPresent } from './grant-store.js'
import type { IntegrationsService } from './integrations-service.js'
import { readBuiltInChoicesIfPresent, readInstalledFileIfPresent } from './registry-store.js'
import type { BuiltInChoice } from './entry-codec.js'
import { BUILTINS_FILE, GRANTS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR, readStoredFile } from './stored-file.js'
import type { Log } from './stored-file.js'

/** Where a private session's folder says which folder its integrations were copied from. */
export const PRIVATE_SOURCE_FILE = 'private-source.json'
const SOURCE_VERSION = 1
/** How often the source is looked at (two `stat` calls). */
export const FOLLOW_INTERVAL_MS = 2_000

/** Records that the integrations in `into` were copied from the folder `from`. Throws when it cannot be written. */
export function writePrivateSource (into: string, from: string): void {
  writeFileAtomic(join(into, INTEGRATIONS_DIR, PRIVATE_SOURCE_FILE), JSON.stringify({ version: SOURCE_VERSION, from }))
}

/** The folder this private session's integrations were copied from, or undefined when it names none. */
export function readPrivateSource (userData: string, log: Log = () => {}): string | undefined {
  const read = readStoredFile(join(userData, INTEGRATIONS_DIR, PRIVATE_SOURCE_FILE), SOURCE_VERSION, log, { setAside: false })
  const from = read.kind === 'read' ? read.file.from : undefined
  return typeof from === 'string' && isAbsolute(from) ? from : undefined
}

/** What a file looks like from outside, so a rewrite of it (an atomic one included) is told from no change. */
function stampOf (path: string): string {
  try {
    const info = statSync(path)
    return `${String(info.size)}:${String(info.mtimeMs)}:${String(info.ino)}`
  } catch {
    return 'absent'
  }
}

export interface PrivateFollow {
  /** Looks at the source and ends what it no longer holds. Never throws. */
  readonly check: () => void
}

export interface PrivateFollowOptions {
  /** This private session's folder. */
  readonly userData: string
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants' | 'change'>
  readonly log?: Log
}

/** A follower of the folder this session was copied from, or undefined when it names none. The first `check` reads the source whatever its look, since it may have changed between the copy and now. */
export function followProfile (options: PrivateFollowOptions): PrivateFollow | undefined {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const from = readPrivateSource(options.userData, log)
  if (from === undefined) return undefined
  const { integrations } = options
  let seen: string | undefined

  const switchOff = (rows: readonly IntegrationEntry[]): void => {
    for (const row of rows) {
      if (row.state === 'off') continue
      // A copy ends with its source even when it is the last search engine on in its mode here: the rule that one stays on is the person's, and this edit is not.
      const result = integrations.change((entries) => setState(entries, { id: row.id, key: row.key }, 'off', { enforced: true }))
      if (!result.ok) log(`[private] ${row.id} could not be switched off here when its source was: ${result.reason}`)
    }
  }

  /** A built-in standard row the profile has off is switched off here too; one that is on there, or that the profile has no choice for, changes nothing. */
  const followStandards = (choices: readonly BuiltInChoice[]): void => {
    const off = new Set(choices.filter((choice) => choice.state === 'off').map((choice) => `${choice.id}\n${choice.key}`))
    switchOff(integrations.entries().filter((row) => row.builtIn && row.type === 'standard' && off.has(`${row.id}\n${row.key}`)))
  }

  /** Switches the copy's grant `id` off, when it is on there. `what` names it in the log. */
  const endGrant = (principal: string, id: string, what: string): void => {
    const record = integrations.grants.get(principal)
    if (record === undefined || !record.grants.some((item) => item.id === id && item.on)) return
    try {
      integrations.grants.put({ ...record, grants: record.grants.map((item) => item.id === id ? { ...item, on: false } : item) })
    } catch (error) {
      log(`[private] the ${what} grant of ${principal} could not be ended here when its source's was: ${String(error)}`)
    }
  }

  return {
    check () {
      try {
        const stamp = `${stampOf(join(from, INTEGRATIONS_DIR, INSTALLED_FILE))}|${stampOf(join(from, INTEGRATIONS_DIR, GRANTS_FILE))}|${stampOf(join(from, INTEGRATIONS_DIR, BUILTINS_FILE))}`
        if (stamp === seen) return
        const source = readInstalledFileIfPresent(from)
        const choices = readBuiltInChoicesIfPresent(from)
        if (source === undefined && choices === undefined) return
        seen = stamp
        if (choices !== undefined) followStandards(choices)
        if (source === undefined) return
        const records = readStoredGrantsIfPresent(from)
        const copies = integrations.entries().filter((entry) => !entry.builtIn && entry.principal !== undefined)
        for (const principal of new Set(copies.map((entry) => entry.principal as string))) {
          const rows = source.entries.filter((entry) => entry.principal === principal)
          const gone = rows.every((entry) => entry.state === 'off' || !allowedInPrivateWindows(entry))
          if (gone) switchOff(copies.filter((entry) => entry.principal === principal))
          // A source that no longer holds a grant on has ended it, whether the row is off or an update dropped the row with the filters or the camera.
          for (const [id, what] of [[HID_GRANT_ID, 'USB'], [CAMERA_GRANT_ID, 'camera']] as const) {
            const off = records !== undefined && !records.some((record) => record.principal === principal && record.grants.some((item) => item.id === id && item.on))
            if (gone || off) endGrant(principal, id, what)
          }
        }
      } catch (error) {
        log(`[private] the integrations this window was copied from could not be followed: ${String(error)}`)
      }
    }
  }
}
