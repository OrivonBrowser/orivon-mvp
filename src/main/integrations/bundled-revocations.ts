// The revocation list this build was made with: the oldest list it will ever use, and the only one a profile that has fetched
// nothing has. Compiled in, so no file beside the program can replace it.
import bundledFile from '../../../resources/integrations/revocations.json'
import { EMPTY_REVOCATIONS, parseRevocations } from '../../integrations/revocations.js'
import type { RevocationList } from '../../integrations/revocations.js'

/** The bundled list; an empty one, said aloud, when the file does not read (a build with a damaged file still starts). */
export function bundledRevocations (raw: unknown = bundledFile): RevocationList {
  const parsed = parseRevocations(raw, Number.POSITIVE_INFINITY)
  if (parsed.ok) return parsed.list
  console.error(`[integrations] the revocation list this build carries is unusable: ${parsed.reason}`)
  return EMPTY_REVOCATIONS
}
