// The headers of a response made from a row's answer: what the answer carried that the core let through (`protocol-answer.ts`), under the core's own, which
// it can never replace. The one the two share is the content security policy: the answer's is sent beside the core's, and a browser enforces both.

import type { GatheredFile } from '../../resolution/providers.js'

/** `core`, with the headers `file` carries added where `core` sets none of that name, and its policy joined to the core's. */
export function withAnswerHeaders (core: Readonly<Record<string, string>>, file: Pick<GatheredFile, 'headers'>): Record<string, string> {
  const answered = file.headers
  if (answered === undefined) return { ...core }
  const merged: Record<string, string> = { ...answered, ...core }
  const policy = answered['content-security-policy']
  const own = core['content-security-policy']
  if (policy !== undefined) merged['content-security-policy'] = own === undefined ? policy : `${own}, ${policy}`
  return merged
}
