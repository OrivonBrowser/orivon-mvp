// The answers of an installed Account's session to `media`: video for the top frame of its own panel while the confirmation sheet shows it,
// and nothing else. Both the request (`getUserMedia()`) and the check (`enumerateDevices()` and the like) are read from the person's record
// each time, so a grant switched off or an origin that stopped allowing the panel answers no from the next question on. The hidden host,
// a frame inside a panel, a panel the sheet has hidden, the microphone and every capture are refused. No Electron value.
import type { WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import { integrationCamera } from '../sessions/integration-camera.js'
import { placedPanelOf } from './hid-panel-route.js'

const asRecord = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
const asOrigin = (value: unknown): string | null => typeof value === 'string' ? originFromUrl(value) : null

/** Video and nothing else, read as an app's camera request is: any other element, the microphone included, refuses the whole request. */
const videoOnly = (types: unknown): boolean => Array.isArray(types) && types.length > 0 && types.every((type) => type === 'video')

/** Whether `origin` is the one the request names, by every field it gave. */
function fromOrigin (origin: string, ...named: unknown[]): boolean {
  const given = named.filter((value) => value !== undefined)
  return given.length > 0 && given.every((value) => asOrigin(value) === origin)
}

/**
 * `getUserMedia({ video })` in the session of `principal`'s host. On a yes the panel is told, so the sheet can say the camera is on;
 * the call that answers is the one that tells it.
 */
export function cameraRequestAllowed (principal: string, origin: string, contents: WebContents | null | undefined, details: unknown): boolean {
  const given = asRecord(details)
  if (!videoOnly(given['mediaTypes']) || given['isMainFrame'] !== true) return false
  if (!fromOrigin(origin, given['requestingUrl'], given['securityOrigin'])) return false
  const panel = placedPanelOf(contents, true)
  if (panel?.cameraOn === undefined || integrationCamera()?.mayUse(principal) !== true) return false
  panel.cameraOn()
  return true
}

/** A permission check about video in the session of `principal`'s host: the same people may be told yes, and nothing is shown for it. */
export function cameraCheckAllowed (principal: string, origin: string, contents: WebContents | null | undefined, requestingOrigin: string, details: unknown): boolean {
  const given = asRecord(details)
  if (given['mediaType'] !== 'video' || given['isMainFrame'] !== true) return false
  if (!fromOrigin(origin, requestingOrigin, given['securityOrigin'], given['embeddingOrigin'])) return false
  return placedPanelOf(contents, true)?.cameraOn !== undefined && integrationCamera()?.mayUse(principal) === true
}
