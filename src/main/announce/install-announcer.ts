// Builds the announcer the process runs, over the verifier requests, the check before publishing and the question panel, and hands the report the
// reader of what it did. The one file here that imports `electron`, through the sheet's tab (`../publish-scan/ask-in-tab.ts`).

import { setPublishingReader } from '../diagnostics/publishing-hook.js'
import { NO_PUNCH } from '../diagnostics/publishing-stated.js'
import type { PortReading, ReachReading } from '../diagnostics/publishing-stated.js'
import { exposeAnnouncerForTests } from '../dev/dev-announcer.js'
import type { PreviewOpener } from '../preview/preview-ports.js'
import { askInTab } from '../publish-scan/ask-in-tab.js'
import { checkBeforePublish, forgetScanAnswers } from '../publish-scan/check-before-publish.js'
import type { BuiltinVerifier } from '../standards/builtin-providers/environment.js'
import { createAnnouncer } from './announcer.js'
import type { Announcer, AnnouncerDeps } from './announcer.js'
import type { ReachSource } from './reach-source.js'
import type { PinningSide } from './pin-after-announce.js'
import { createPublishingHold } from './publishing-hold.js'
import type { KeepingReading, PublishingHold, PublishingHoldDeps } from './publishing-hold.js'
import { keptNames } from './kept-names-store.js'
import { publishingRecordIn } from './publishing-record.js'
import { AnnounceStats } from './stats.js'

/** What tells the announcer that a Delete or a clear of cached data changed what the node keeps: the verifier's `forget-events.ts`, handed in by `index.ts`. */
export interface ForgetNotices {
  /** Announces or lasting addresses were removed from the node. Returns the unsubscribe. */
  readonly onChanged: (listener: () => void) => () => void
  /** Cached data was cleared: the node's store is gone with every announce. Returns the unsubscribe. */
  readonly onCleared: (listener: () => void) => () => void
}

export interface AnnouncerInputs {
  readonly verifier: Pick<BuiltinVerifier, 'verifierIpfsPins' | 'verifierIpfsPublish'>
  /** Opens the sealed preview a sheet's link names; without it the sheet has no link. */
  readonly previews?: PreviewOpener | undefined
  /** Whether the person has named a relay the node publishes through. */
  readonly relaySet: () => boolean
  /** The router's port as the other way for visitors to reach this computer: whether it may be opened, what the person's yes opens, and where it stands. */
  readonly port?: PortWay
  /** Whether the person keeps published sites announced; on when absent. */
  readonly announcing?: () => boolean
  /** Whether the person's mode answers the sheet that asks for a yes to announcing; none does when absent. */
  readonly answeredByMode?: AnnouncerDeps['answeredByMode']
  /** How many times a partition of a caller has been retired, as a Delete of the site does: a yes given before that is not one any more. */
  readonly retirementsOf?: (caller: string) => number
  /** What keeps the node running while something is published; told after each call that changes what the node announces or names. Without it the report says nothing is kept. */
  readonly publishing?: PublishingHold
  /** Told when a Delete removed announces or lasting addresses, and when cached data was cleared: the node is asked again what it keeps, and after a clear what the person said yes to is forgotten. */
  readonly forgets?: ForgetNotices
  /** What Delete did to announces and lasting addresses so far, in counts for the report. */
  readonly deletes?: () => Readonly<Record<string, number>>
  /** The pinning service the person chose, if any. */
  readonly pinning?: PinningSide | undefined
  readonly log?: (line: string) => void
}

/** The way to reach this computer, as the report states it of what the browser knows. */
const portOf = ({ portOpening, mapping, via, fellBack }: ReachReading): PortReading => ({ portOpening, mapping, via, fellBack })

/** What a report says of keeping published sites reachable while nothing watches the node. */
const NOT_KEEPING: KeepingReading = { announcing: 'on', keyStorage: 'unused', nodeKeys: 'unknown', plainLeft: false, held: false, roots: 0, names: 0, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }, record: 'ok', punch: NO_PUNCH }

/** What the announcer needs of the port a node publishes through. */
export interface PortWay {
  readonly opens: () => boolean
  readonly yes: () => Promise<void>
  readonly reach: ReachSource
}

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
  return createPublishingHold({ keptNames: keptNames.count, ...inputs, log, ...(privateSession || folder === undefined ? {} : { record: publishingRecordIn(folder) }) })
}

/** Builds the process's announcer, in place of any built before. The check before publishing must be installed first. */
export function installAnnouncer ({ verifier, previews, relaySet, port, announcing, answeredByMode, retirementsOf, publishing, forgets, deletes, pinning, log = (line) => { console.log(line) } }: AnnouncerInputs): Announcer {
  const stats = new AnnounceStats(log, relaySet, port === undefined ? undefined : () => ({ portOpening: port.opens(), mapping: port.reach.mapping().state, via: port.reach.via?.() ?? 'none', fellBack: port.reach.fellBack?.() ?? 'none' }), keptNames.counts)
  const announcer = createAnnouncer({ verifier, check: checkBeforePublish, ask: askInTab, previews, relaySet, ...(port !== undefined && { portOpens: port.opens, onYes: port.yes, reach: port.reach }), ...(announcing !== undefined && { announcing }), ...(answeredByMode !== undefined && { answeredByMode }), ...(retirementsOf !== undefined && { retirementsOf }), ...(pinning !== undefined && { pinning }), ...(publishing !== undefined && { onChange: () => { publishing.refresh().catch(() => {}) } }), stats })
  setPublishingReader(() => {
    const { relaySet: set, reach } = stats.reading()
    return { relaySet: set, reach: portOf(reach), keeping: publishing?.reading() ?? NOT_KEEPING, delete: deletes?.() ?? {} }
  })
  forgets?.onChanged(() => { publishing?.refresh().catch(() => {}) })
  // A site that keeps a name, or lets one go, changes what the node must stay up for.
  keptNames.onChange(() => { publishing?.refresh().catch(() => {}) })
  // The files the person said yes to, and the answers they gave to the check, are gone from the node with its store: the next announce of a site is asked about again.
  forgets?.onCleared(() => { publishing?.forgotten(); announcer.yes.clear(); forgetScanAnswers() })
  exposeAnnouncerForTests(announcer, stats)
  return announcer
}
