// A private session's integrations are copies of the opening profile's, taken once. This keeps them from outliving what the person does
// to the originals in the meantime, in one direction only: a copy ends when its source row is removed, switched off or no longer allowed
// in private windows, and each capability grant the ledger holds for the copy's principal ends when the source's ends or is narrowed (the
// device and camera grants of an Account among them, with the same check as every other kind). A built-in standard's row follows the same way: the switch the person
// turns off in the profile is turned off here, because a standard that is off is served to no one and a window that kept it on would still
// serve it. That edit is made in memory, so everything that reacts to the person's own switch reacts to it (the devices are forgotten, the
// open panel closes, the host leaves). Nothing is ever given back: a source that was switched on again, or granted more, changes no copy.
// The source is read with `readInstalledFileIfPresent`, `readBuiltInChoicesIfPresent` and the ledger's own storage; a file that is
// missing or cannot be read says nothing, because the window that opened a private one may have closed and taken its folder with it.
// A principal's grants end through the broker (`revokePersisted`), so what a grant opened (a device, the camera, a socket) is closed with it.
import { statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { Broker } from '../../broker/broker-contracts.js'
import { grantsPath as ledgerGrantsPath, nodeLedgerStorage } from '../../broker/grants/node-ledger-storage.js'
import { isCapabilityKind } from '../../broker/policy/request-grant.js'
import { widensAuthority } from '../../broker/policy/update.js'
import type { PatternSet } from '../../broker/policy/update.js'
import { setState } from '../../integrations/registry-edit.js'
import { allowedInPrivateWindows } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { IntegrationsService } from './integrations-service.js'
import { declaresCapabilities } from './principal-manifest.js'
import { declaredKinds } from './principal-grants.js'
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

/** The broker's members a private session ends a copy's capability grants through, and reads which are held. */
export type FollowLedger = Pick<Broker, 'revokePersisted'> & { readonly app: Pick<Broker['app'], 'isRegisteredSync' | 'grantedPatternsSync'> }

export interface PrivateFollowOptions {
  /** This private session's folder. */
  readonly userData: string
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants' | 'change'>
  /** The broker the copies' principals are registered with, read at each look since it may not be up at the first. Without it no capability grant is followed. */
  readonly ledger?: () => FollowLedger | undefined
  readonly log?: Log
}

/** The kinds the profile's ledger holds for `principal`, with the patterns each is granted over; nothing when it holds none or its file cannot be read. */
function sourceKinds (from: string, principal: string): PatternSet {
  const rows = nodeLedgerStorage(from).readGrants(principal) ?? {}
  return Object.fromEntries(Object.entries(rows).filter(([kind]) => isCapabilityKind(kind)).map(([kind, row]) => [kind, row.patterns]))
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

  /**
   * Ends each capability grant the copy of `entry` holds that its source no longer holds over the same patterns, or all of them when the source is `gone`.
   * A copy that is not registered holds none yet, which a later look finds once it is (the stamp carries it).
   */
  const endGrants = (ledger: FollowLedger, entry: IntegrationEntry, principal: string, gone: boolean): void => {
    const declaration = entry.declaration
    if (declaration === undefined || !declaresCapabilities(declaration) || !ledger.app.isRegisteredSync(principal)) return
    const source: PatternSet = gone ? {} : sourceKinds(from, principal)
    for (const kind of declaredKinds(declaration)) {
      const held = ledger.app.grantedPatternsSync(principal, kind)
      const kept = source[kind]
      if (held === undefined || (kept !== undefined && !widensAuthority({ [kind]: kept }, { [kind]: held }))) continue
      ledger.revokePersisted(principal, kind).catch((error: unknown) => { log(`[private] the ${kind} grant of ${principal} could not be ended here when its source's was: ${String(error)}`) })
    }
  }

  return {
    check () {
      try {
        const ledger = options.ledger?.()
        const copies = integrations.entries().filter((entry) => !entry.builtIn && entry.principal !== undefined)
        const principals = [...new Set(copies.map((entry) => entry.principal as string))]
        // The source's ledger files and which copies the broker holds are part of the look: a copy registered after the first look is looked at again.
        const held = ledger === undefined ? 'no ledger' : principals.map((principal) => `${stampOf(ledgerGrantsPath(from, principal))}${ledger.app.isRegisteredSync(principal) ? '+' : '-'}`).join(',')
        const stamp = `${stampOf(join(from, INTEGRATIONS_DIR, INSTALLED_FILE))}|${stampOf(join(from, INTEGRATIONS_DIR, GRANTS_FILE))}|${stampOf(join(from, INTEGRATIONS_DIR, BUILTINS_FILE))}|${held}`
        if (stamp === seen) return
        const source = readInstalledFileIfPresent(from)
        const choices = readBuiltInChoicesIfPresent(from)
        if (source === undefined && choices === undefined) return
        seen = stamp
        if (choices !== undefined) followStandards(choices)
        if (source === undefined) return
        for (const principal of principals) {
          const rows = source.entries.filter((entry) => entry.principal === principal)
          const gone = rows.every((entry) => entry.state === 'off' || !allowedInPrivateWindows(entry))
          const own = copies.filter((entry) => entry.principal === principal)
          if (gone) switchOff(own)
          const declaring = own.find((entry) => entry.declaration !== undefined)
          if (ledger !== undefined && declaring !== undefined) endGrants(ledger, declaring, principal, gone)
        }
      } catch (error) {
        log(`[private] the integrations this window was copied from could not be followed: ${String(error)}`)
      }
    }
  }
}
