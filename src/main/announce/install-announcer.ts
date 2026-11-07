// Builds the announcer the process runs, over the verifier requests, the check before publishing and the question panel, and hands the report the
// reader of what it did. The one file here that imports `electron`, through the sheet's tab (`../publish-scan/ask-in-tab.ts`).

import { setPublishingReader } from '../diagnostics/publishing-hook.js'
import { exposeAnnouncerForTests } from '../dev/dev-announcer.js'
import type { PreviewOpener } from '../preview/preview-ports.js'
import { askInTab } from '../publish-scan/ask-in-tab.js'
import { checkBeforePublish } from '../publish-scan/check-before-publish.js'
import type { BuiltinVerifier } from '../standards/builtin-providers/environment.js'
import { createAnnouncer } from './announcer.js'
import type { Announcer } from './announcer.js'
import { createPublishingHold } from './publishing-hold.js'
import type { KeepingReading, PublishingHold, PublishingHoldDeps } from './publishing-hold.js'
import { publishingRecordIn } from './publishing-record.js'
import { AnnounceStats } from './stats.js'

export interface AnnouncerInputs {
  readonly verifier: Pick<BuiltinVerifier, 'verifierIpfsPins' | 'verifierIpfsPublish'>
  /** Opens the sealed preview a sheet's link names; without it the sheet has no link. */
  readonly previews?: PreviewOpener | undefined
  /** Whether the person has set a relay the node publishes through. */
  readonly relaySet: () => boolean
  /** Whether the person keeps published sites announced; on when absent. */
  readonly announcing?: () => boolean
  /** How many times a partition of a caller has been retired, as a Delete of the site does: a yes given before that is not one any more. */
  readonly retirementsOf?: (caller: string) => number
  /** What keeps the node running while something is published; told after each call that changes what the node announces or names. Without it the report says nothing is kept. */
  readonly publishing?: PublishingHold
  readonly log?: (line: string) => void
}

/** What a report says of keeping published sites reachable while nothing watches the node. */
const NOT_KEEPING: KeepingReading = { announcing: 'on', keyStorage: 'unused', nodeKeys: 'unknown', plainLeft: false, held: false, roots: 0, names: 0, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }, record: 'ok' }

export interface PublishingInputs extends Omit<PublishingHoldDeps, 'record' | 'relaySet' | 'log' | 'sleep'> {
  /** The profile's folder, where the held state is recorded; absent keeps nothing. */
  readonly folder?: string | undefined
  /** A private session holds nothing and records nothing: its keys and identity live for the run. */
  readonly privateSession?: boolean
  readonly relaySet: () => boolean
  readonly log?: (line: string) => void
}

/** Builds what keeps the node running while something is published. It starts nothing until `resume`. */
export function installPublishingHold ({ folder, privateSession = false, log = (line) => { console.log(line) }, ...inputs }: PublishingInputs): PublishingHold {
  return createPublishingHold({ ...inputs, log, ...(privateSession || folder === undefined ? {} : { record: publishingRecordIn(folder) }) })
}

/** Builds the process's announcer, in place of any built before. The check before publishing must be installed first. */
export function installAnnouncer ({ verifier, previews, relaySet, announcing, retirementsOf, publishing, log = (line) => { console.log(line) } }: AnnouncerInputs): Announcer {
  const stats = new AnnounceStats(log, relaySet)
  const announcer = createAnnouncer({ verifier, check: checkBeforePublish, ask: askInTab, previews, relaySet, ...(announcing !== undefined && { announcing }), ...(retirementsOf !== undefined && { retirementsOf }), ...(publishing !== undefined && { onChange: () => { publishing.refresh().catch(() => {}) } }), stats })
  setPublishingReader(() => ({ ...stats.reading(), keeping: publishing?.reading() ?? NOT_KEEPING }))
  exposeAnnouncerForTests(announcer, stats)
  return announcer
}
