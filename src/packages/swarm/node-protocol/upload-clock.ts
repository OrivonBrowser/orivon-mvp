// How long an upload to a node with no chequebook should take, when it is called paused, and the words for each stage. The node answers an upload
// only when every chunk is taken, so the browser sees no count of chunks sent: the clock below is the credit the peers give, from the constants in
// the README, and a pause is shown as the network giving credit back, never as a failure. Pure.
import { sizeWords } from './storage-plan.js'

/** About 1,800 chunks go out at once before the peers' credit must come back (README, What an upload costs before a chequebook). Provisional. */
export const CREDIT_BURST_BYTES = 7_000_000
/** After that, credit comes back at about 500 chunks a second. Provisional. */
export const CREDIT_RATE_BYTES_PER_SECOND = 2_000_000
/** Finding peers, building the tree and the manifest, before the first chunk. */
const START_SECONDS = 10
/** How far past the expected time an upload runs before it is called paused. */
const PAUSE_GRACE_SECONDS = 30
/** The time the node waits for one chunk to be taken before it ends the upload; sent as the upload's own limit. Provisional: settled by a real upload. */
export const CHUNK_TIMEOUT_SECONDS = 120
/** The longest an upload runs, whatever its chunks do: a ceiling, so a call that never answers still ends. Provisional. */
export const MAX_UPLOAD_SECONDS = 900

/** Seconds an upload of `bytes` takes on the credit model, from the first request to the node's answer. */
export function expectedSeconds (bytes: number): number {
  return START_SECONDS + Math.max(0, bytes - CREDIT_BURST_BYTES) / CREDIT_RATE_BYTES_PER_SECOND
}

export type UploadPhase = 'sending' | 'paused' | 'failed'

/** What an upload of `bytes` that began `elapsedMs` ago is called: paused past its expected time and a grace, failed only at the ceiling. */
export function phaseOf (bytes: number, elapsedMs: number): UploadPhase {
  const seconds = elapsedMs / 1000
  if (seconds >= MAX_UPLOAD_SECONDS) return 'failed'
  return seconds > expectedSeconds(bytes) + PAUSE_GRACE_SECONDS ? 'paused' : 'sending'
}

function durationWords (seconds: number): string {
  if (seconds < 60) return 'under a minute'
  const minutes = Math.round(seconds / 60)
  return `about ${String(minutes)} minute${minutes === 1 ? '' : 's'}`
}

export function sendingWords (bytes: number): string {
  return `Uploading ${sizeWords(bytes)} to Swarm. A folder this size takes ${durationWords(expectedSeconds(bytes))}.`
}

export function pausedWords (): string {
  return 'Paused while the network gives credit back before it takes more. A large folder can wait a few minutes. Nothing is lost, and the upload carries on by itself.'
}

/** Why an upload did not end well. `token-unread`: the token of a node the person named could not be read, so no request was made; the browser's own node has none, so its words are not here. */
export type FailedBecause = 'no-peer' | 'ceiling' | 'refused' | 'too-big' | 'unreachable' | 'unauthorized' | 'unverified' | 'token-unread'

export function failedWords (because: Exclude<FailedBecause, 'token-unread'>): string {
  switch (because) {
    case 'no-peer': return `No peer took a chunk for ${String(CHUNK_TIMEOUT_SECONDS)} seconds, so the upload stopped. Nothing of it is promised to stay. Try again in a while.`
    case 'ceiling': return `The upload ran for ${String(MAX_UPLOAD_SECONDS / 60)} minutes without finishing and was stopped. Nothing of it is promised to stay. Try again with a smaller folder.`
    case 'refused': return 'The node refused the upload: the storage cannot take it. Open the Swarm package in Integrations to see the batch.'
    case 'too-big': return 'The node cannot list this many files side by side in its index, so nothing was uploaded. Put the files in folders and try again.'
    case 'unreachable': return 'Orivon\'s Swarm node did not answer. Check the Swarm package in Integrations, then try again.'
    case 'unauthorized': return 'The node refused the request. Check the Swarm package in Integrations, then try again.'
    case 'unverified': return 'The node answered, but what it holds under that reference is not the folder that was sent, so Orivon did not accept it.'
  }
}
