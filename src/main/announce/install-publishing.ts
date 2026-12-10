// Builds what main keeps of publishing now that the node's page answers the publish and address groups: the book of the yes answers the gate asks, the hold that keeps the node running while something is published,
// the reader the report states the way to be reached and the hold from, and what a Delete or a clear of cached data does to them. It imports no `electron`.

import type { MappingState, PunchFailure } from '../../protocols/ipfs-node/reach.js'
import { setPublishingReader } from '../diagnostics/publishing-hook.js'
import { NO_PUNCH } from '../diagnostics/publishing-stated.js'
import type { PortReading } from '../diagnostics/publishing-stated.js'
import { forgetScanAnswers } from '../publish-scan/check-before-publish.js'
import { createPublishingHold } from './publishing-hold.js'
import type { KeepingReading, PublishingHold, PublishingHoldDeps } from './publishing-hold.js'
import { publishingRecordIn } from './publishing-record.js'
import { YesBook } from './yes-book.js'

/** What tells main that a Delete or a clear of cached data changed what the node keeps: the verifier's `forget-events.ts`, handed in by `index.ts`. */
export interface ForgetNotices {
  /** Announces or lasting addresses were removed from the node. Returns the unsubscribe. */
  readonly onChanged: (listener: () => void) => () => void
  /** Cached data was cleared: the node's store is gone with every announce. Returns the unsubscribe. */
  readonly onCleared: (listener: () => void) => () => void
}

/** What the browser reads of the router's port as the way for visitors to reach this computer: whether it may be asked for one, and how the node's page last said the node was started to be reached. */
export interface PortWay {
  readonly opens: () => boolean
  readonly reach: {
    readonly mapping: () => MappingState
    /** How the node was last started to be reached: on the router's port, by punching a hole, or neither. For the report. */
    readonly via?: () => 'port' | 'punch' | 'none'
    /** Why the node was sent back from punching to listening in this run, or none. For the report. */
    readonly fellBack?: () => PunchFailure | 'none'
  }
}

export interface PublishingInputs extends Omit<PublishingHoldDeps, 'record' | 'relaySet' | 'log' | 'sleep'> {
  /** The profile's folder, where the held state is recorded; absent keeps nothing. */
  readonly folder?: string | undefined
  /** A private session holds nothing and records nothing: its keys and identity live for the run. */
  readonly privateSession?: boolean
  readonly relaySet: () => boolean
  readonly log?: (line: string) => void
}

export interface PublishingInstall {
  /** Whether the person has named a relay the node publishes through. */
  readonly relaySet: () => boolean
  /** The router's port as the other way for visitors to reach this computer; without it the report states none. */
  readonly port?: PortWay
  /** What keeps the node running while something is published. Without it the report says nothing is kept. */
  readonly publishing?: PublishingHold
  /** Told when a Delete removed announces or lasting addresses, and when cached data was cleared: the node is asked again what it keeps, and after a clear what the person said yes to is forgotten. */
  readonly forgets?: ForgetNotices
  /** What Delete did to announces and lasting addresses so far, in counts for the report. */
  readonly deletes?: () => Readonly<Record<string, number>>
}

/** What a report says of the way to reach this computer when nothing says it. */
const NO_PORT: PortReading = { portOpening: false, mapping: 'off', via: 'none', fellBack: 'none' }

/** What a report says of keeping published sites reachable while nothing watches the node. */
const NOT_KEEPING: KeepingReading = { announcing: 'on', keyStorage: 'unused', nodeKeys: 'unknown', plainLeft: false, held: false, roots: 0, names: 0, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }, record: 'ok', punch: NO_PUNCH }

/** The way to reach this computer, as the report states it of what the browser knows. */
const portOf = (port: PortWay | undefined): PortReading => port === undefined ? NO_PORT : { portOpening: port.opens(), mapping: port.reach.mapping().state, via: port.reach.via?.() ?? 'none', fellBack: port.reach.fellBack?.() ?? 'none' }

/** Builds what keeps the node running while something is published. It starts nothing until `resume`. */
export function installPublishingHold ({ folder, privateSession = false, log = (line) => { console.log(line) }, ...inputs }: PublishingInputs): PublishingHold {
  return createPublishingHold({ ...inputs, log, ...(privateSession || folder === undefined ? {} : { record: publishingRecordIn(folder) }) })
}

/** Builds the process's book of yes answers and what the report and a Delete reach, in place of any built before. The check before publishing must be installed first. */
export function installPublishing ({ relaySet, port, publishing, forgets, deletes }: PublishingInstall): { readonly yes: YesBook } {
  const yes = new YesBook()
  setPublishingReader(() => ({ relaySet: relaySet(), reach: portOf(port), keeping: publishing?.reading() ?? NOT_KEEPING, delete: deletes?.() ?? {} }))
  forgets?.onChanged(() => { publishing?.refresh().catch(() => {}) })
  // The files the person said yes to, and the answers they gave to the check, are gone from the node with its store: the next announce of a site is asked about again.
  forgets?.onCleared(() => { publishing?.forgotten(); yes.clear(); forgetScanAnswers() })
  return { yes }
}
