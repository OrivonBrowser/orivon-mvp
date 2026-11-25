// The shape of the names sites keep as the verifier host reports them to main for the profile: each a site's key scope, a name, a signed record in base64 and the seconds between
// puts, within the bounds a site and the node have. Main trusts nothing the host says, so a list outside them is dropped whole.

import { isRecord } from './host-message-guards.js'

const MAX_HELD_NAMES = 256
const MAX_HELD_RECORD_CHARS = Math.ceil(10 * 1024 / 3) * 4

export function isHeldNames (value: unknown): boolean {
  return Array.isArray(value) && value.length <= MAX_HELD_NAMES && value.every((entry) => isRecord(entry) && typeof entry['site'] === 'string' && entry['site'].length <= 207 && typeof entry['name'] === 'string' && entry['name'].length <= 100 &&
    typeof entry['record'] === 'string' && entry['record'].length <= MAX_HELD_RECORD_CHARS && typeof entry['every'] === 'number' && Number.isSafeInteger(entry['every']) && entry['every'] >= 3600 && entry['every'] <= 86_400)
}
