// How many of a channel's places a call may take, by whether it serves a page the person asked to open. No Electron.
import type { CallLane } from '../../standards/call-context.js'

/**
 * Of the channel's places, the ones only a call that serves a page the person asked to open may take: the calls a site makes through the
 * integration, and the lookups a page's own files cause, stop at the rest, so neither can leave the person's page without a place.
 * Provisional: it follows `PAGE_LANE_IN_FLIGHT` of the router, and a measured count of a busy resolver's open calls would settle it.
 */
export const PAGE_LANE_ROOM = 8

/** The calls that may be in flight on a channel of `limit` places before a call in `lane` is refused. `InboundCall.lane` is read here and never sent to the integration. */
export function placesFor (lane: CallLane | undefined, limit: number): number {
  return lane === 'page' ? limit : limit - PAGE_LANE_ROOM
}

/**
 * How many calls that serve anything but a page the person asked to open the integration is handed at once: the rest wait in main,
 * oldest first. An integration that answers one call at a time serves the page's call after at most this many, never after every call
 * a site already made. Provisional: a measured count of a busy resolver's open calls would settle it.
 */
export const OTHER_LANE_WINDOW = 8
