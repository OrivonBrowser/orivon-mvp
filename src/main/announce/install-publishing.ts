// Builds what main keeps of publishing now that the node's page answers the publish and address groups: the book of the yes answers the gate asks, the reader the report states the way to be reached from,
// and what a clear of cached data does to them. It imports no `electron`.

import type { MappingState, PunchFailure } from '../../protocols/ipfs-node/reach.js'
import { setPublishingReader } from '../diagnostics/publishing-hook.js'
import type { PortReading } from '../diagnostics/publishing-stated.js'
import { forgetScanAnswers } from '../publish-scan/check-before-publish.js'
import { YesBook } from './yes-book.js'

/** What tells main that cached data was cleared: the verifier's `forget-events.ts`, handed in by `index.ts`. */
export interface ForgetNotices {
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

export interface PublishingInstall {
  /** Whether the person has named a relay the node publishes through. */
  readonly relaySet: () => boolean
  /** The router's port as the other way for visitors to reach this computer; without it the report states none. */
  readonly port?: PortWay
  /** Told when cached data was cleared: what the person said yes to is forgotten. */
  readonly forgets?: ForgetNotices
}

/** What a report says of the way to reach this computer when nothing says it. */
const NO_PORT: PortReading = { portOpening: false, mapping: 'off', via: 'none', fellBack: 'none' }

/** The way to reach this computer, as the report states it of what the browser knows. */
const portOf = (port: PortWay | undefined): PortReading => port === undefined ? NO_PORT : { portOpening: port.opens(), mapping: port.reach.mapping().state, via: port.reach.via?.() ?? 'none', fellBack: port.reach.fellBack?.() ?? 'none' }

/** Builds the process's book of yes answers and what the report and a clear of cached data reach, in place of any built before. The check before publishing must be installed first. */
export function installPublishing ({ relaySet, port, forgets }: PublishingInstall): { readonly yes: YesBook } {
  const yes = new YesBook()
  setPublishingReader(() => ({ relaySet: relaySet(), reach: portOf(port) }))
  // The files the person said yes to, and the answers they gave to the check, are gone from the node with its store: the next announce of a site is asked about again.
  forgets?.onCleared(() => { yes.clear(); forgetScanAnswers() })
  return { yes }
}
